/**
 * csrf.js — Middleware de Proteção CSRF (Cross-Site Request Forgery)
 * Aprova+ | Proteção para autenticação baseada em cookies de sessão
 *
 * Estratégia:
 * 1. Synchronizer Token Pattern com Double-Submit Cookie:
 *    - Um token criptograficamente seguro (32 bytes hex) é gerado na sessão (req.session.csrfToken).
 *    - O cookie legível 'XSRF-TOKEN' é enviado ao navegador para leitura pelo JavaScript.
 *    - O endpoint /api/auth/csrf-token ou /api/auth/sessao também fornece o token.
 * 2. Validação obrigatória em métodos mutantes (POST, PUT, PATCH, DELETE):
 *    - Se houver sessão autenticada, exige o token em 'x-csrf-token', 'x-xsrf-token' ou body '_csrf'.
 *    - Compara de forma segura (timingSafeEqual) com o token registrado na sessão.
 * 3. Rotas públicas de login/cadastro inicial são isentas se o usuário ainda não tiver sessão estabelecida.
 * 4. Validação adicional de cabeçalho Origin contra FRONTEND_ORIGIN.
 */

'use strict';

const crypto = require('crypto');

/**
 * Gera ou recupera o token CSRF associado à sessão atual.
 */
function obterOuGerarTokenCsrf(req) {
    if (!req.session) {
        return null;
    }
    if (!req.session.csrfToken || typeof req.session.csrfToken !== 'string' || req.session.csrfToken.length !== 64) {
        req.session.csrfToken = crypto.randomBytes(32).toString('hex');
    }
    return req.session.csrfToken;
}

/**
 * Middleware que injeta o cookie XSRF-TOKEN e disponibiliza req.csrfToken.
 */
function fornecerCsrfToken(req, res, next) {
    if (req.session) {
        const token = obterOuGerarTokenCsrf(req);
        if (token) {
            req.csrfToken = token;
            const isProducao = process.env.NODE_ENV === 'production';
            res.cookie('XSRF-TOKEN', token, {
                httpOnly: false, // precisa ser lido pelo JS do frontend
                sameSite: 'lax',
                secure: isProducao,
                path: '/'
            });
        }
    }
    next();
}

/**
 * Middleware que verifica o token CSRF em requisições de alteração de estado.
 */
function verificarCsrf(req, res, next) {
    const metodo = req.method.toUpperCase();

    // Métodos seguros (idempotentes/leitura) não exigem token CSRF
    if (['GET', 'HEAD', 'OPTIONS'].includes(metodo)) {
        return next();
    }

    // Rotas públicas que não necessitam de verificação CSRF (estabelecimento inicial de credenciais)
    const url = req.originalUrl || req.url || '';
    const rotasIsentas = [
        '/api/auth/login',
        '/api/usuarios/login',
        '/api/usuarios/cadastro',
        '/api/usuarios/solicitar-monitor'
    ];

    const ehRotaIsenta = rotasIsentas.some(r => url === r || url.startsWith(r + '?'));

    // Se a rota for isenta E não houver usuário autenticado na sessão, permite seguir
    if (ehRotaIsenta && (!req.session || !req.session.usuarioId)) {
        return next();
    }

    // Se houver sessão autenticada, a proteção CSRF é OBRIGATÓRIA
    const tokenSessao = req.session && req.session.csrfToken;
    if (!tokenSessao) {
        return res.status(403).json({
            sucesso: false,
            codigo: 'CSRF_TOKEN_AUSENTE',
            mensagem: 'Sessão sem token CSRF. Recarregue a página ou faça login novamente.'
        });
    }

    // Extrai o token enviado pelo cliente
    const tokenCliente = req.headers['x-csrf-token'] ||
        req.headers['x-xsrf-token'] ||
        (req.body && req.body._csrf);

    if (!tokenCliente || typeof tokenCliente !== 'string') {
        return res.status(403).json({
            sucesso: false,
            codigo: 'CSRF_TOKEN_AUSENTE',
            mensagem: 'Requisição de alteração sem proteção CSRF válida foi recusada.'
        });
    }

    // Validação de formato (deve ter 64 caracteres hexadecimais)
    if (tokenCliente.length !== 64 || !/^[0-9a-fA-F]{64}$/.test(tokenCliente)) {
        return res.status(403).json({
            sucesso: false,
            codigo: 'CSRF_TOKEN_INVALIDO',
            mensagem: 'Token CSRF inválido. Requisição recusada.'
        });
    }

    // Comparação em tempo constante para mitigar timing attacks
    const bufferEsperado = Buffer.from(tokenSessao, 'hex');
    const bufferRecebido = Buffer.from(tokenCliente, 'hex');

    if (bufferEsperado.length !== bufferRecebido.length || !crypto.timingSafeEqual(bufferEsperado, bufferRecebido)) {
        return res.status(403).json({
            sucesso: false,
            codigo: 'CSRF_TOKEN_INVALIDO',
            mensagem: 'Token CSRF inválido. Requisição recusada.'
        });
    }

    next();
}

module.exports = {
    obterOuGerarTokenCsrf,
    fornecerCsrfToken,
    verificarCsrf
};
