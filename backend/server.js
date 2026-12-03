'use strict';

const express = require('express');
const cors = require('cors');
const path = require('path');
const dotenv = require('dotenv');
const session = require('express-session');
const crypto = require('crypto');

// Carrega .env antes de qualquer require que acesse process.env
const envPath = path.resolve(__dirname, '../.env');
dotenv.config({ path: envPath });

const db = require('./services/jsonDatabase');
const { normalizarTipo } = require('./middleware/auth');
const { fornecerCsrfToken, obterOuGerarTokenCsrf } = require('./middleware/csrf');
const usuarioRoutes = require('./routes/usuarioRoutes');
const diagnosticoRoutes = require('./routes/diagnosticoRoutes');
const professorRoutes = require('./routes/professorRoutes');
const monitorRoutes = require('./routes/monitorRoutes');
const adminRoutes = require('./routes/adminRoutes');

const app = express();
const isProducao = process.env.NODE_ENV === 'production';
const frontendOrigin = process.env.FRONTEND_ORIGIN || 'http://localhost:3000';

// ==========================================
// SEGREDO DA SESSÃO
// ==========================================
const sessionSecret = process.env.SESSION_SECRET;
if (!sessionSecret || sessionSecret.length < 32) {
    console.error(
        '[FATAL] SESSION_SECRET ausente ou muito curto no .env.\n' +
        'Gere um segredo seguro: node -e "console.log(require(\'crypto\').randomBytes(48).toString(\'hex\'))"\n' +
        'e adicione SESSION_SECRET=<valor> ao arquivo .env'
    );
    process.exit(1);
}

// ==========================================
// MIDDLEWARES GLOBAIS
// ==========================================

// CORS — controle estrito de origem e credenciais
app.use(cors({
    origin: (origin, callback) => {
        // Permite requisições sem origin (como mobile apps, curl ou same-origin fetch)
        if (!origin) return callback(null, true);
        if (origin === frontendOrigin || (!isProducao && (origin.includes('localhost') || origin.includes('127.0.0.1')))) {
            return callback(null, true);
        }
        return callback(new Error('Origem não permitida pelo CORS'));
    },
    credentials: true  // obrigatório para o cookie de sessão cruzar o fetch
}));

app.use(express.json());

// ── Sessões seguras ───────────────────────────────────────────────────────────
app.use(session({
    name: 'aprova.sid',         // nome opaco — não revela tecnologia
    secret: sessionSecret,
    resave: false,              // não regrava sessão inalterada
    saveUninitialized: false,   // não cria sessão vazia (GDPR-friendly)
    rolling: true,              // renova maxAge a cada requisição ativa
    cookie: {
        httpOnly: true,         // inacessível via JavaScript do cliente
        sameSite: 'lax',        // primeira linha de defesa contra CSRF
        secure: isProducao,     // apenas HTTPS em produção; false em localhost
        maxAge: 8 * 60 * 60 * 1000  // 8 horas
    }
}));

// Injeção do token CSRF em cookie acessível e na sessão
app.use(fornecerCsrfToken);

// Servir frontend estático
app.use(express.static(path.join(__dirname, '../frontend')));

// ==========================================
// ROTA RAIZ — Tela de seleção de acesso
// ==========================================
app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, '../frontend/index.html'));
});

// ==========================================
// AUTH — Login, Logout, Sessão atual, Token CSRF
// Estas rotas gerenciam a identidade e segurança da sessão
// ==========================================

/**
 * GET /api/auth/csrf-token
 * Fornece o token CSRF atual da sessão
 */
app.get('/api/auth/csrf-token', (req, res) => {
    const csrfToken = obterOuGerarTokenCsrf(req);
    res.json({
        sucesso: true,
        csrfToken
    });
});

/**
 * POST /api/auth/login
 * Verifica credenciais, cria sessão no servidor, seta cookie HttpOnly e emite token CSRF.
 * Body: { email, senha, perfilSolicitado }
 */
app.post('/api/auth/login', async (req, res) => {
    const { email, senha, perfilSolicitado } = req.body || {};

    if (!email || !senha) {
        return res.status(400).json({ sucesso: false, mensagem: 'E-mail e senha são obrigatórios.' });
    }

    try {
        const bcrypt = require('bcrypt');
        const usuarios = await db.getTable('usuarios');
        const emailNorm = String(email).trim().toLowerCase();

        const usuario = usuarios.find(
            u => u.email && u.email.trim().toLowerCase() === emailNorm
        );

        // Resposta genérica — não revela se o e-mail existe
        if (!usuario) {
            return res.status(401).json({ sucesso: false, mensagem: 'E-mail ou senha inválidos.' });
        }

        const senhaCorreta = await bcrypt.compare(String(senha), usuario.senha);
        if (!senhaCorreta) {
            return res.status(401).json({ sucesso: false, mensagem: 'E-mail ou senha inválidos.' });
        }

        // ── Validação rigorosa para monitores — requer aprovação explícita e conta ativa ──
        if (normalizarTipo(usuario.tipo) === 'monitor') {
            const statusSolicitacao = String(usuario.status_solicitacao || '').trim().toLowerCase();
            if (statusSolicitacao === 'pendente') {
                return res.status(403).json({
                    sucesso: false,
                    codigo: 'MONITOR_PENDENTE',
                    mensagem: 'Sua solicitação ainda está aguardando aprovação pelo administrador. Você receberá uma confirmação quando for aprovado.'
                });
            }
            if (statusSolicitacao === 'rejeitado') {
                return res.status(403).json({
                    sucesso: false,
                    codigo: 'MONITOR_REJEITADO',
                    mensagem: 'Sua solicitação de cadastro como monitor não foi aprovada. Entre em contato com a equipe administrativa para mais informações.'
                });
            }
            if (statusSolicitacao === 'suspenso') {
                return res.status(403).json({
                    sucesso: false,
                    codigo: 'MONITOR_SUSPENSO',
                    mensagem: 'Sua conta de monitor está suspensa. Entre em contato com o administrador.'
                });
            }
            if (statusSolicitacao === 'revogado') {
                return res.status(403).json({
                    sucesso: false,
                    codigo: 'MONITOR_REVOGADO',
                    mensagem: 'O acesso desta conta de monitor foi revogado pelo administrador.'
                });
            }
            if (statusSolicitacao !== 'aprovado') {
                return res.status(403).json({
                    sucesso: false,
                    codigo: 'MONITOR_BLOQUEADO',
                    mensagem: 'Acesso de monitor não autorizado.'
                });
            }
        }

        if (usuario.ativo === false) {
            return res.status(403).json({
                sucesso: false,
                mensagem: 'Conta desativada. Entre em contato com o administrador.'
            });
        }

        const tipoReal = normalizarTipo(usuario.tipo);

        // Se o usuário solicitou login em portal específico (ex: admin, professor), valida autorização de perfil
        if (perfilSolicitado) {
            const perfilSolNorm = normalizarTipo(perfilSolicitado);
            if (perfilSolNorm === 'admin' && tipoReal !== 'admin') {
                return res.status(403).json({
                    sucesso: false,
                    codigo: 'ACESSO_NEGADO_PERFIL',
                    mensagem: 'Acesso negado: esta conta não possui privilégios de administrador.'
                });
            }
            // Área pedagógica compartilhada: 'professor' aceita contas professor e monitor
            if (perfilSolNorm === 'professor' && tipoReal !== 'professor' && tipoReal !== 'monitor') {
                return res.status(403).json({
                    sucesso: false,
                    codigo: 'ACESSO_NEGADO_PERFIL',
                    mensagem: 'Acesso negado: esta conta não possui privilégios pedagógicos de professor ou monitor.'
                });
            }
            if (perfilSolNorm === 'monitor' && tipoReal !== 'monitor' && tipoReal !== 'professor') {
                return res.status(403).json({
                    sucesso: false,
                    codigo: 'ACESSO_NEGADO_PERFIL',
                    mensagem: 'Acesso negado: esta conta não possui privilégios de monitor.'
                });
            }
            if (perfilSolNorm === 'estudante' && tipoReal !== 'estudante') {
                return res.status(403).json({
                    sucesso: false,
                    codigo: 'ACESSO_NEGADO_PERFIL',
                    mensagem: 'Acesso negado: esta conta não é de estudante.'
                });
            }
        }

        // Perfil autenticado é extraído do banco e retornado na resposta para direcionamento seguro

        // ── Regenera sessão antes de salvar dados (previne Session Fixation) ──
        req.session.regenerate((err) => {
            if (err) {
                console.error('[login] Erro ao regenerar sessão:', err);
                return res.status(500).json({ sucesso: false, mensagem: 'Erro ao criar sessão.' });
            }

            // Armazena APENAS o ID no servidor — nunca perfil vindo do cliente
            req.session.usuarioId   = Number(usuario.id);
            req.session.usuarioTipo = tipoReal; // cache — middleware revalida no banco

            // Gera token CSRF específico da nova sessão
            const csrfToken = obterOuGerarTokenCsrf(req);

            // Salva sessão explicitamente antes de responder
            req.session.save((saveErr) => {
                if (saveErr) {
                    console.error('[login] Erro ao salvar sessão:', saveErr);
                    return res.status(500).json({ sucesso: false, mensagem: 'Erro ao iniciar sessão.' });
                }

                res.cookie('XSRF-TOKEN', csrfToken, {
                    httpOnly: false,
                    sameSite: 'lax',
                    secure: isProducao,
                    path: '/'
                });

                const redirectDestino = tipoReal === 'admin'
                    ? 'painel-admin.html'
                    : (tipoReal === 'professor' || tipoReal === 'monitor')
                        ? 'painel-professor.html'
                        : 'dashboard.html';

                // Retorna apenas dados não-sensíveis para o frontend + token CSRF
                res.json({
                    sucesso: true,
                    mensagem: 'Login realizado com sucesso!',
                    csrfToken,
                    redirect: redirectDestino,
                    usuario: {
                        id: usuario.id,
                        nome: usuario.nome,
                        email: usuario.email,
                        tipo: tipoReal,
                        objetivo: usuario.objetivo || null,
                        ativo: usuario.ativo !== false
                    }
                });
            });
        });

    } catch (erro) {
        console.error('[login] Erro:', erro.message);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao realizar login.' });
    }
});

/**
 * POST /api/auth/logout
 * Destrói a sessão no servidor e limpa os cookies.
 */
app.post('/api/auth/logout', (req, res) => {
    req.session.destroy((err) => {
        if (err) {
            console.error('[logout] Erro ao destruir sessão:', err);
        }
        res.clearCookie('aprova.sid', { path: '/' });
        res.clearCookie('XSRF-TOKEN', { path: '/' });
        res.json({ sucesso: true, mensagem: 'Sessão encerrada com sucesso.' });
    });
});

/**
 * GET /api/auth/sessao
 * Retorna os dados do usuário da sessão atual e seu token CSRF.
 * Usado pelo frontend para verificar se ainda há sessão ativa.
 */
app.get('/api/auth/sessao', async (req, res) => {
    const idSessao = req.session && req.session.usuarioId;

    if (!idSessao) {
        return res.status(401).json({ sucesso: false, mensagem: 'Sem sessão ativa.' });
    }

    try {
        const usuarios = await db.getTable('usuarios');
        const usuario = usuarios.find(u => Number(u.id) === idSessao);

        if (!usuario) {
            req.session.destroy(() => {});
            return res.status(401).json({ sucesso: false, mensagem: 'Sessão inválida.' });
        }

        if (normalizarTipo(usuario.tipo) === 'monitor') {
            const statusSolicitacao = String(usuario.status_solicitacao || '').trim().toLowerCase();
            if (statusSolicitacao !== 'aprovado' || usuario.ativo === false) {
                req.session.destroy(() => {});
                const codigos = {
                    pendente: 'MONITOR_PENDENTE',
                    rejeitado: 'MONITOR_REJEITADO',
                    suspenso: 'MONITOR_SUSPENSO',
                    revogado: 'MONITOR_REVOGADO'
                };
                const mensagens = {
                    pendente: 'Sua solicitação ainda está aguardando aprovação pelo administrador.',
                    rejeitado: 'Sua solicitação de cadastro como monitor não foi aprovada.',
                    suspenso: 'Sua conta de monitor está suspensa.',
                    revogado: 'O acesso desta conta de monitor foi revogado pelo administrador.'
                };
                return res.status(403).json({
                    sucesso: false,
                    codigo: codigos[statusSolicitacao] || 'MONITOR_BLOQUEADO',
                    mensagem: mensagens[statusSolicitacao] || 'Acesso de monitor não autorizado.'
                });
            }
        }

        if (usuario.ativo === false) {
            req.session.destroy(() => {});
            return res.status(401).json({ sucesso: false, mensagem: 'Sessão inválida.' });
        }

        const tipoReal = normalizarTipo(usuario.tipo);
        req.session.usuarioTipo = tipoReal;

        const csrfToken = obterOuGerarTokenCsrf(req);

        res.json({
            sucesso: true,
            csrfToken,
            usuario: {
                id: usuario.id,
                nome: usuario.nome,
                email: usuario.email,
                tipo: tipoReal,
                objetivo: usuario.objetivo || null
            }
        });
    } catch (erro) {
        console.error('[sessao] Erro:', erro.message);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao verificar sessão.' });
    }
});

// ==========================================
// ROTAS DO SISTEMA
// ==========================================
app.use('/api/usuarios', usuarioRoutes);
app.use('/api/diagnosticos', diagnosticoRoutes);
app.use('/api/professor', professorRoutes);
app.use('/api/monitor', monitorRoutes);
app.use('/api/admin', adminRoutes);

// ==========================================
// TESTE DO BANCO DE DADOS
// ==========================================
app.get('/api/teste-banco', async (req, res) => {
    try {
        const dados = await db.readData();
        const tabelas = dados.tables ? Object.keys(dados.tables) : [];
        res.json({
            sucesso: true,
            mensagem: 'Banco de dados JSON funcionando com sucesso!',
            banco: dados.database || 'aprova_plus',
            tabelas
        });
    } catch (erro) {
        console.error('ERRO BANCO JSON:', erro);
        res.status(500).json({ sucesso: false, mensagem: erro.message });
    }
});

// ==========================================
// TRATAMENTO GLOBAL DE ERROS E AUDITORIA
// ==========================================
const auditService = require('./services/auditService');

app.use(async (err, req, res, next) => {
    console.error('[ERRO NÃO TRATADO]', err);
    try {
        await auditService.registrarErro({
            rota: req.originalUrl || req.url,
            metodo: req.method,
            mensagem: err.message || 'Erro interno no servidor.',
            statusCode: err.status || 500,
            ip: req.ip
        });
    } catch (_) {}

    if (res.headersSent) {
        return next(err);
    }
    res.status(err.status || 500).json({
        sucesso: false,
        mensagem: 'Ocorreu um erro interno ao processar sua requisição.'
    });
});

// ==========================================
// INICIAR SERVIDOR
// ==========================================
const PORTA = process.env.PORT || 3000;

let serverInstance = null;
if (require.main === module) {
    serverInstance = app.listen(PORTA, () => {
        console.log(`🚀 Servidor Aprova+ rodando em http://localhost:${PORTA}`);
        console.log(`🔐 Sessões: HttpOnly cookie | SameSite=Lax | Secure=${isProducao}`);
        console.log(`🛡️  CSRF: Synchronizer Token ativo em mutações de estado`);
        console.log(`📋 Painel Professor: http://localhost:${PORTA}/painel-professor.html`);
        console.log(`🔧 Painel Admin:     http://localhost:${PORTA}/painel-admin.html`);
    });
}

module.exports = app;