/**
 * auth.js — Middleware de Autenticação e Autorização
 * Aprova+ | Controle de Acesso por Perfil via Sessão Segura
 *
 * Estratégia: a identidade vem EXCLUSIVAMENTE de req.session.usuarioId,
 * estabelecida pelo servidor no momento do login (POST /api/auth/login).
 * Nenhum header, parâmetro ou corpo de requisição é aceito como prova
 * de identidade. O banco é consultado a cada requisição protegida para
 * confirmar que o usuário existe, está ativo e possui o perfil necessário.
 */

'use strict';

const db = require('../services/jsonDatabase');

/**
 * Normaliza valores de tipo do banco para os perfis canônicos.
 * Perfis reconhecidos: 'estudante', 'professor', 'monitor', 'admin'.
 */
function normalizarTipo(tipo) {
    if (!tipo) return 'estudante';
    const t = String(tipo).trim().toLowerCase();
    if (t === 'admin' || t === 'administrador') return 'admin';
    if (t === 'professor' || t === 'professor/monitor') return 'professor';
    if (t === 'monitor') return 'monitor';
    return 'estudante';
}

/**
 * autenticarUsuario — middleware principal de autenticação por sessão.
 *
 * Fonte de identidade: req.session.usuarioId (gerenciado pelo servidor).
 * Rejeita qualquer tentativa de injetar identidade via header ou body.
 *
 * Popula req.usuarioAutenticado com dados reais do banco.
 */
async function autenticarUsuario(req, res, next) {
    // ── Fonte de identidade: SOMENTE sessão do servidor ──────────────────
    const idSessao = req.session && req.session.usuarioId;

    if (!idSessao || typeof idSessao !== 'number' || idSessao <= 0) {
        return res.status(401).json({
            sucesso: false,
            mensagem: 'Sessão inexistente ou expirada. Faça login para continuar.'
        });
    }

    // ── Consulta banco — nunca confia em headers externos ─────────────────
    try {
        const usuarios = await db.getTable('usuarios');
        const usuario = usuarios.find(u => Number(u.id) === idSessao);

        if (!usuario) {
            // Sessão existe mas usuário foi removido do banco — invalida
            req.session.destroy(() => {});
            return res.status(401).json({
                sucesso: false,
                mensagem: 'Conta não encontrada. Faça login novamente.'
            });
        }

        // ── Verificação rigorosa para monitores — requer aprovação explícita e conta ativa ──
        if (normalizarTipo(usuario.tipo) === 'monitor') {
            const statusSolicitacao = String(usuario.status_solicitacao || '').trim().toLowerCase();
            // Monitor requer aprovação explícita e conta ativa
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

        // ── Verifica conta ativa para os demais perfis (estudante, professor, admin) ──
        if (usuario.ativo === false) {
            req.session.destroy(() => {});
            return res.status(403).json({
                sucesso: false,
                mensagem: 'Conta desativada. Entre em contato com o administrador.'
            });
        }

        const tipoNormalizado = normalizarTipo(usuario.tipo);

        // ── Atualiza sessão com tipo real (sincroniza possíveis mudanças de perfil)
        req.session.usuarioTipo = tipoNormalizado;

        // ── Popula req com dados reais do banco (sem senha) ──────────────
        req.usuarioAutenticado = {
            id: Number(usuario.id),
            nome: usuario.nome,
            email: usuario.email,
            tipo: tipoNormalizado,
            objetivo: usuario.objetivo || 'ENEM'
        };

        next();
    } catch (erro) {
        console.error('[auth] Erro ao verificar autenticação:', erro.message);
        return res.status(500).json({
            sucesso: false,
            mensagem: 'Erro interno ao verificar autenticação.'
        });
    }
}

/**
 * requerEstudante — deve ser usado após autenticarUsuario.
 */
function requerEstudante(req, res, next) {
    if (!req.usuarioAutenticado) {
        return res.status(401).json({ sucesso: false, mensagem: 'Não autenticado.' });
    }
    if (req.usuarioAutenticado.tipo !== 'estudante') {
        return res.status(403).json({
            sucesso: false,
            mensagem: 'Acesso restrito a estudantes.'
        });
    }
    next();
}

/**
 * requerProfessor — deve ser usado após autenticarUsuario.
 */
function requerProfessor(req, res, next) {
    if (!req.usuarioAutenticado) {
        return res.status(401).json({ sucesso: false, mensagem: 'Não autenticado.' });
    }
    if (req.usuarioAutenticado.tipo !== 'professor') {
        return res.status(403).json({
            sucesso: false,
            mensagem: 'Acesso restrito a professores.'
        });
    }
    next();
}

/**
 * requerMonitor — deve ser usado após autenticarUsuario.
 */
function requerMonitor(req, res, next) {
    if (!req.usuarioAutenticado) {
        return res.status(401).json({ sucesso: false, mensagem: 'Não autenticado.' });
    }
    if (req.usuarioAutenticado.tipo !== 'monitor') {
        return res.status(403).json({
            sucesso: false,
            mensagem: 'Acesso restrito a monitores.'
        });
    }
    next();
}

/**
 * requerMonitorOuProfessor — para funcionalidades pedagógicas compartilhadas.
 */
function requerMonitorOuProfessor(req, res, next) {
    if (!req.usuarioAutenticado) {
        return res.status(401).json({ sucesso: false, mensagem: 'Não autenticado.' });
    }
    const tipo = req.usuarioAutenticado.tipo;
    if (tipo !== 'monitor' && tipo !== 'professor') {
        return res.status(403).json({
            sucesso: false,
            mensagem: 'Acesso restrito a monitores e professores.'
        });
    }
    next();
}

/**
 * requerAdmin — deve ser usado após autenticarUsuario.
 */
function requerAdmin(req, res, next) {
    if (!req.usuarioAutenticado) {
        return res.status(401).json({ sucesso: false, mensagem: 'Não autenticado.' });
    }
    if (req.usuarioAutenticado.tipo !== 'admin') {
        return res.status(403).json({
            sucesso: false,
            mensagem: 'Acesso restrito a administradores.'
        });
    }
    next();
}

/**
 * requerProfessorOuAdmin — professor e admin podem executar operações pedagógicas.
 */
function requerProfessorOuAdmin(req, res, next) {
    if (!req.usuarioAutenticado) {
        return res.status(401).json({ sucesso: false, mensagem: 'Não autenticado.' });
    }
    const tipo = req.usuarioAutenticado.tipo;
    if (tipo !== 'professor' && tipo !== 'admin' && tipo !== 'monitor') {
        return res.status(403).json({
            sucesso: false,
            mensagem: 'Acesso restrito a professores, monitores e administradores.'
        });
    }
    next();
}

/**
 * verificarPropriedadeEstudante — Garante que um estudante só consulte ou altere
 * os seus próprios registros. Se outro usuário_id for fornecido em params, query, body
 * ou headers, a requisição é terminantemente recusada com 403 Forbidden.
 * Também bloqueia tentativas de alteração de privilégio/perfil via body.
 */
function verificarPropriedadeEstudante(req, res, next) {
    if (!req.usuarioAutenticado) {
        return res.status(401).json({ sucesso: false, mensagem: 'Não autenticado.' });
    }

    const idAutenticado = req.usuarioAutenticado.id;
    const ehEstudante = req.usuarioAutenticado.tipo === 'estudante';

    // Bloqueia tentativas de estudante alterar perfil/tipo via body
    if (ehEstudante && req.body) {
        const perfilTentado = req.body.perfil || req.body.tipo;
        if (perfilTentado !== undefined && perfilTentado !== null) {
            const perfilStr = String(perfilTentado).trim().toLowerCase();
            const perfisProtegidos = ['admin', 'administrador', 'professor', 'monitor', 'professor/monitor'];
            if (perfisProtegidos.includes(perfilStr)) {
                return res.status(403).json({
                    sucesso: false,
                    codigo: 'ACESSO_NEGADO_PERFIL',
                    mensagem: 'Acesso negado: estudantes não têm permissão para alterar perfil ou privilégios de conta.'
                });
            }
        }
    }

    // Lista de potenciais identificadores enviados pelo cliente
    const candidatos = [
        req.params && req.params.usuario_id,
        req.params && req.params.id_usuario,
        req.query && req.query.usuario_id,
        req.query && req.query.id_usuario,
        req.body && req.body.usuario_id,
        req.body && req.body.id_usuario,
        req.headers && req.headers['x-usuario-id'],
        req.headers && req.headers['usuario_id']
    ];

    for (const idCandidato of candidatos) {
        if (idCandidato !== undefined && idCandidato !== null && idCandidato !== '') {
            const idNum = Number(idCandidato);
            if (!isNaN(idNum) && idNum !== idAutenticado) {
                if (ehEstudante) {
                    return res.status(403).json({
                        sucesso: false,
                        codigo: 'ACESSO_NEGADO_PROPRIEDADE',
                        mensagem: 'Acesso negado: você não tem permissão para acessar ou modificar registros de outro estudante.'
                    });
                }
            }
        }
    }

    next();
}

module.exports = {
    autenticarUsuario,
    requerEstudante,
    requerProfessor,
    requerMonitor,
    requerMonitorOuProfessor,
    requerAdmin,
    requerProfessorOuAdmin,
    verificarPropriedadeEstudante,
    normalizarTipo
};
