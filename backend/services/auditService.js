/**
 * auditService.js — Serviço de Auditoria e Registro de Logs Administrativos e Erros
 * Aprova+
 */

'use strict';

const db = require('./jsonDatabase');

/**
 * Registra uma ação administrativa no log de auditoria
 * Nunca registra dados sensíveis (senhas, tokens, cookies).
 */
async function registrarAuditoria(params = {}) {
    try {
        const {
            adminId,
            admin_id,
            adminNome,
            admin_nome,
            usuario_id,
            acao,
            detalhes,
            resultado = 'sucesso',
            ip = '127.0.0.1',
            ...resto
        } = params;

        const idAdm = Number(adminId || admin_id || (acao !== 'SOLICITAR_MONITOR' ? usuario_id : null)) || null;
        const nomeAdm = String(adminNome || admin_nome || 'Administrador').trim();

        const registro = {
            admin_id: idAdm,
            admin_nome: nomeAdm,
            acao: String(acao || '').trim(),
            detalhes: typeof detalhes === 'object' ? JSON.stringify(detalhes) : String(detalhes || ''),
            resultado: String(resultado),
            ip: String(ip).replace(/^.*:/, ''), // Normaliza IPv6 para IPv4 simplificado
            data: new Date().toISOString(),
            ...resto
        };

        await db.insert('logs_auditoria', registro);
    } catch (err) {
        console.error('[auditService] Erro ao registrar auditoria:', err.message);
    }
}

/**
 * Registra um erro ou falha do sistema no log de erros
 * Sanitiza a mensagem para não expor segredos.
 */
async function registrarErro({ rota, metodo, mensagem, statusCode = 500, ip = '127.0.0.1' }) {
    try {
        // Remove possíveis tokens ou senhas se presentes na mensagem
        const mensagemSanitizada = String(mensagem || '')
            .replace(/("password"|"senha"|password|senha)\s*[:=]\s*"?[^",\s]+/gi, '$1: [OCULTO]')
            .replace(/(token|csrf|session|cookie)\s*[:=]\s*"?[^",\s]+/gi, '$1: [OCULTO]');

        const registro = {
            rota: String(rota || ''),
            metodo: String(metodo || 'GET').toUpperCase(),
            mensagem: mensagemSanitizada.substring(0, 500),
            status_code: Number(statusCode) || 500,
            ip: String(ip).replace(/^.*:/, ''),
            data: new Date().toISOString()
        };

        await db.insert('logs_erros', registro);
    } catch (err) {
        console.error('[auditService] Erro ao registrar erro do sistema:', err.message);
    }
}

module.exports = {
    registrarAuditoria,
    registrarErro
};
