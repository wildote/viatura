const express = require('express');
const session = require('express-session');
const bodyParser = require('body-parser');
const bcrypt = require('bcryptjs');
const db = require('./db');
const PDFDocument = require('pdfkit');

const app = express();
app.set('view engine', 'ejs');
app.use(express.static('public'));
app.use(bodyParser.urlencoded({ extended: false }));

app.use(session({
  secret: 'segredo-muito-secreto',
  resave: false,
  saveUninitialized: true
}));

// Middleware para proteger rotas
function checkAuth(req, res, next) {
  if (!req.session.userId) {
    return res.redirect('/login');
  }
  next();
}

// Lista completa dos códigos dos itens (1.1 até 10.3)
const codigosItens = [
  "1","1.2","1.3",
  "2.1","2.2","2.3",
  "3.1","3.2","3.3",
  "4.1","4.2","4.3",
  "5.1","5.2","5.3",
  "6.1","6.2","6.3",
  "7.1","7.2","7.3",
  "8.1","8.2","8.3",
  "9.1","9.2","9.3",
  "10.1","10.2","10.3"
];

// Página inicial (redireciona para login ou dashboard)
app.get('/', (req, res) => {
  if (req.session.userId) return res.redirect('/dashboard');
  res.redirect('/login');
});

// Tela de cadastro de usuário
app.get('/cadastro', (req, res) => {
  res.render('cadastro', { error: null });
});

app.post('/cadastro', async (req, res) => {
  const { nome, email, senha, cargo } = req.body;
  if (!nome || !email || !senha || !cargo) return res.render('cadastro', { error: 'Todos os campos são obrigatórios.' });

  try {
    const [userExists] = await db.query('SELECT * FROM usuarios WHERE email = ?', [email]);
    if (userExists.length > 0) {
      return res.render('cadastro', { error: 'Email já cadastrado.' });
    }
    const hash = await bcrypt.hash(senha, 10);
    await db.query('INSERT INTO usuarios (nome, email, senha, cargo) VALUES (?, ?, ?, ?)', [nome, email, hash, cargo]);
    res.redirect('/login');
  } catch (err) {
    console.error(err);
    res.render('cadastro', { error: 'Erro no cadastro.' });
  }
});

// Login
app.get('/login', (req, res) => {
  res.render('login', { error: null });
});

app.post('/login', async (req, res) => {
  const { email, senha } = req.body;
  try {
    const [rows] = await db.query('SELECT * FROM usuarios WHERE email = ?', [email]);
    const user = rows[0];
    if (!user) return res.render('login', { error: 'Usuário não encontrado.' });
    const valid = await bcrypt.compare(senha, user.senha);
    if (!valid) return res.render('login', { error: 'Senha inválida.' });
    req.session.userId = user.id;
    req.session.userName = user.nome;
    req.session.userCargo = user.cargo;
    res.redirect('/dashboard');
  } catch (err) {
    console.error(err);
    res.render('login', { error: 'Erro no login.' });
  }
});

// Logout
app.get('/logout', (req, res) => {
  req.session.destroy();
  res.redirect('/login');
});

// Dashboard - lista inspeções e link para novo formulário
app.get('/dashboard', checkAuth, async (req, res) => {
  const [inspecoes] = await db.query('SELECT * FROM inspecoes ORDER BY criado_em DESC');
  res.render('dashboard', { userName: req.session.userName, inspecoes });
});

// Formulário de inspeção
app.get('/formulario', checkAuth, (req, res) => {
  res.render('formulario', { userName: req.session.userName, error: null });
});

// Salvar inspeção com todos os itens
app.post('/formulario', checkAuth, async (req, res) => {
  try {
    const { unidade_militar, num_veiculo, matricula, data_viagem } = req.body;

    // Salva a inspeção
    const [result] = await db.query(
      'INSERT INTO inspecoes (unidade_militar, num_veiculo, matricula, data_viagem) VALUES (?, ?, ?, ?)',
      [unidade_militar, num_veiculo, matricula, data_viagem]
    );
    const inspecaoId = result.insertId;

    const itens = [];

    for (const codigo of codigosItens) {
      const codigoCampo = codigo.replace('.', '_');

      itens.push({
        codigo,
        descricao: req.body[`item_${codigoCampo}_desc`] || 'Descrição não informada',
        op: req.body[`item_${codigoCampo}_op`] === 'on' ? 1 : 0,
        nop: req.body[`item_${codigoCampo}_nop`] === 'on' ? 1 : 0,
        nome: req.body[`item_${codigoCampo}_nome`] || '',
        observacao: req.body[`item_${codigoCampo}_obs`] || ''
      });
    }

    for (const item of itens) {
      await db.query(
        'INSERT INTO itens_inspecao (inspecao_id, codigo, descricao, op, nop, nome, observacao) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [inspecaoId, item.codigo, item.descricao, item.op, item.nop, item.nome, item.observacao]
      );
    }

    res.redirect('/dashboard');
  } catch (err) {
    console.error(err);
    res.render('formulario', { userName: req.session.userName, error: 'Erro ao salvar inspeção.' });
  }
});

// Página para assinar inspeção
app.get('/assinaturas/:id', checkAuth, async (req, res) => {
  const inspecaoId = req.params.id;

  const [assinaturas] = await db.query('SELECT usuario_id FROM assinaturas WHERE inspecao_id = ?', [inspecaoId]);
  const jaAssinou = assinaturas.some(a => a.usuario_id === req.session.userId);

  if (assinaturas.length >= 3 && !jaAssinou) {
    return res.send('Limite de assinaturas alcançado.');
  }

  if (!jaAssinou) {
    await db.query('INSERT INTO assinaturas (inspecao_id, usuario_id) VALUES (?, ?)', [inspecaoId, req.session.userId]);
  }

  const [assinaturasDetalhes] = await db.query(
    `SELECT u.nome, u.cargo, a.data_assinatura FROM assinaturas a 
     JOIN usuarios u ON a.usuario_id = u.id WHERE a.inspecao_id = ?`, [inspecaoId]);

  res.render('assinaturas', {
    userName: req.session.userName,
    inspecaoId,
    assinaturas: assinaturasDetalhes
  });
});

// Rota para gerar PDF da inspeção com todos os itens e assinaturas
app.get('/inspecao/:id/pdf', checkAuth, async (req, res) => {
  const inspecaoId = req.params.id;

  try {
    const [[inspecao]] = await db.query('SELECT * FROM inspecoes WHERE id = ?', [inspecaoId]);
    if (!inspecao) return res.status(404).send('Inspeção não encontrada');

    const [itens] = await db.query('SELECT * FROM itens_inspecao WHERE inspecao_id = ? ORDER BY codigo ASC', [inspecaoId]);

    const [assinaturas] = await db.query(
      `SELECT u.nome, u.cargo, a.data_assinatura FROM assinaturas a 
       JOIN usuarios u ON a.usuario_id = u.id WHERE a.inspecao_id = ?`, [inspecaoId]
    );

    const doc = new PDFDocument({ margin: 50, size: 'A4' });

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename=inspecao_${inspecaoId}.pdf`);

    doc.pipe(res);

    // Cabeçalho
    doc.fontSize(18).text('INSPEÇÃO DE VIAGEM TOYOTA LAND CRUISER 70', { align: 'center', underline: true });
    doc.moveDown();

    doc.fontSize(12);
    doc.text(`Unidade Militar: ${inspecao.unidade_militar}`);
    doc.text(`Número do Veículo: ${inspecao.num_veiculo}`);
    doc.text(`Matrícula: ${inspecao.matricula}`);
    doc.text(`Data da Viagem: ${inspecao.data_viagem.toISOString().slice(0, 10)}`);

    doc.moveDown();
    doc.moveTo(doc.x, doc.y).lineTo(doc.page.width - doc.page.margins.right, doc.y).stroke();
    doc.moveDown();

    // Itens da inspeção
    doc.fontSize(14).text('Itens da Inspeção:', { underline: true });
    doc.moveDown(0.5);

    itens.forEach(item => {
      doc.fontSize(12).fillColor('black').text(`${item.codigo} - ${item.descricao}`);
      doc.text(`OP: ${item.op ? 'Sim' : 'Não'} | N/OP: ${item.nop ? 'Sim' : 'Não'}`);
      doc.text(`Nome: ${item.nome || '-'}`);
      doc.text(`Observação: ${item.observacao || '-'}`);
      doc.moveDown(0.7);
    });

    doc.moveDown();
    doc.moveTo(doc.x, doc.y).lineTo(doc.page.width - doc.page.margins.right, doc.y).stroke();
    doc.moveDown();

    // Assinaturas
    doc.fontSize(14).text('Assinaturas:', { underline: true });
    doc.moveDown(0.5);

    if (assinaturas.length === 0) {
      doc.fontSize(12).text('Nenhuma assinatura registrada.');
    } else {
      assinaturas.forEach(a => {
        const dataFormatada = new Date(a.data_assinatura).toLocaleString();
        doc.fontSize(12).text(`${a.nome} (${a.cargo}) - Assinado em: ${dataFormatada}`);
        doc.moveDown(0.3);
      });
    }

    doc.end();

  } catch (error) {
    console.error(error);
    res.status(500).send('Erro ao gerar PDF');
  }
});

app.listen(3000, () => {
  console.log('Servidor rodando na porta 3000');
});
