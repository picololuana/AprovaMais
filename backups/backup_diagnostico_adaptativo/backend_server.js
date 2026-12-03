const express = require('express');
const cors = require('cors');
const path = require('path');
const dotenv = require('dotenv');

// Carrega .env com caminho absoluto confiável independente do cwd
const envPath = path.resolve(__dirname, '../.env');
dotenv.config({ path: envPath });

const db = require('./services/jsonDatabase');
const usuarioRoutes = require('./routes/usuarioRoutes');

const app = express();

// ==========================================
// CONFIGURAÇÕES
// ==========================================

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, '../frontend')));

// ==========================================
// ROTAS DE USUÁRIOS
// ==========================================

app.use('/api/usuarios', usuarioRoutes);

// ==========================================
// TESTE DA API
// ==========================================

app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, '../frontend/login.html'));
});

// ==========================================
// TESTE DO BANCO DE DADOS
// ==========================================

app.get('/api/teste-banco', async (req, res) => {
    try {
        const dados = await db.readData();
        const tabelas = dados.tables ? Object.keys(dados.tables) : [];

        res.json({
            sucesso: true,
            mensagem: 'Banco de dados JSON (data/dados.json) funcionando com sucesso!',
            banco: dados.database || 'aprova_plus',
            tabelas: tabelas
        });

    } catch (erro) {
        console.error('ERRO BANCO JSON:', erro);

        res.status(500).json({
            sucesso: false,
            mensagem: erro.message || 'Erro desconhecido no banco de dados local',
            erro: String(erro)
        });
    }
});

// ==========================================
// INICIAR SERVIDOR
// ==========================================

const PORTA = 3000;

app.listen(PORTA, () => {
    console.log(
        `🚀 Servidor Aprova+ rodando em http://localhost:${PORTA}`
    );
});