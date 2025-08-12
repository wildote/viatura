const mysql = require('mysql2/promise');

const pool = mysql.createPool({
  host: 'localhost',    // geralmente localhost no XAMPP
  user: 'root',         // usuário padrão do MySQL no XAMPP
  password: '',         // senha padrão geralmente é vazia no XAMPP
  database: 'inspecao_db',
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0
});

module.exports = pool;

