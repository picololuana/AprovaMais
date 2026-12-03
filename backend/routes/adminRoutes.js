/**
 * adminRoutes.js — Rotas Administrativas Completas
 * Aprova+ | Todas protegidas por autenticação, perfil de admin e CSRF em mutações
 */

'use strict';

const express = require('express');
const router = express.Router();
const { autenticarUsuario, requerAdmin } = require('../middleware/auth');
const { verificarCsrf } = require('../middleware/csrf');
const adminController = require('../controllers/adminController');
const usuarioController = require('../controllers/usuarioController');

// Todas as rotas do painel requerem autenticação + perfil de admin
router.use(autenticarUsuario);
router.use(requerAdmin);

// ==========================================
// 1. VISÃO GERAL
// ==========================================
router.get('/visao-geral', adminController.visaoGeral);

// ==========================================
// 2. GERENCIAMENTO DE USUÁRIOS
// ==========================================
router.get('/usuarios', adminController.listarUsuarios);
router.get('/usuarios/:id', adminController.verUsuario);
router.get('/usuarios/:id/detalhes', adminController.detalhesUsuario);
router.post('/usuarios', verificarCsrf, adminController.criarUsuario);
router.patch('/usuarios/:id/perfil', verificarCsrf, adminController.alterarPerfil);
router.patch('/usuarios/:id/status', verificarCsrf, adminController.alterarStatusConta);

// ==========================================
// 3. CONTEÚDOS: DISCIPLINAS E ASSUNTOS
// ==========================================
router.get('/disciplinas', adminController.listarDisciplinas);
router.post('/disciplinas', verificarCsrf, adminController.criarDisciplina);
router.put('/disciplinas/:id', verificarCsrf, adminController.editarDisciplina);
router.delete('/disciplinas/:id', verificarCsrf, adminController.excluirDisciplina);

router.get('/assuntos', adminController.listarAssuntos);
router.post('/assuntos', verificarCsrf, adminController.criarAssunto);
router.put('/assuntos/:id', verificarCsrf, adminController.editarAssunto);
router.delete('/assuntos/:id', verificarCsrf, adminController.excluirAssunto);

// ==========================================
// 4. CONTEÚDOS: BANCO DE QUESTÕES
// ==========================================
router.get('/questoes/stats', usuarioController.adminEstatisticasQuestoes);
router.get('/questoes', usuarioController.adminListarQuestoes);
router.get('/questoes/:id', adminController.obterQuestao);
router.post('/questoes', verificarCsrf, usuarioController.adminCriarQuestao);
router.put('/questoes/:id', verificarCsrf, usuarioController.adminEditarQuestao);
router.patch('/questoes/:id/status', verificarCsrf, usuarioController.adminAlterarStatusQuestao);
router.delete('/questoes/:id', verificarCsrf, usuarioController.adminExcluirQuestao);

// ==========================================
// 5. REDAÇÕES
// ==========================================
router.get('/redacoes', adminController.listarRedacoes);
router.get('/redacoes/:id', adminController.verRedacao);

// ==========================================
// 6. RECLAMAÇÕES E SUPORTE
// ==========================================
router.get('/suporte', adminController.listarSuporte);
router.get('/suporte/:id', adminController.verSuporte);
router.patch('/suporte/:id', verificarCsrf, adminController.atualizarSuporte);

// ==========================================
// 7. MONITORAMENTO E SAÚDE DO SISTEMA
// ==========================================
router.get('/monitoramento/saude', adminController.saudeSistema);
router.get('/monitoramento/auditoria', adminController.listarLogsAuditoria);
router.get('/monitoramento/erros', adminController.listarLogsErros);
router.delete('/monitoramento/erros', verificarCsrf, adminController.limparLogsErros);

// ==========================================
// 8. CONFIGURAÇÕES ADMINISTRATIVAS
// ==========================================
router.get('/configuracoes', adminController.obterConfiguracoes);
router.patch('/configuracoes', verificarCsrf, adminController.atualizarConfiguracoes);

// ==========================================
// 9. GERENCIAMENTO DE MONITORES
// ==========================================
router.get('/monitores/stats', adminController.estatisticasMonitores);
router.get('/monitores/solicitacoes', adminController.listarSolicitacoesMonitores);
router.get('/monitores', adminController.listarMonitores);
router.get('/monitores/:id', adminController.obterMonitor);
router.post('/monitores', verificarCsrf, adminController.criarMonitor);
router.put('/monitores/:id', verificarCsrf, adminController.editarMonitor);
router.patch('/monitores/:id/status', verificarCsrf, adminController.alterarStatusMonitor);
// Fluxo de aprovação
router.post('/monitores/:id/aprovar', verificarCsrf, adminController.aprovarMonitor);
router.post('/monitores/:id/rejeitar', verificarCsrf, adminController.rejeitarMonitor);
router.post('/monitores/:id/suspender', verificarCsrf, adminController.suspenderMonitor);
router.post('/monitores/:id/reativar', verificarCsrf, adminController.reativarMonitor);
router.post('/monitores/:id/revogar', verificarCsrf, adminController.revogarMonitor);
router.delete('/monitores/:id', verificarCsrf, adminController.excluirMonitor);
// Vínculos com estudantes
router.post('/monitores/:id/estudantes', verificarCsrf, adminController.vincularEstudanteMonitor);
router.post('/monitores/:id/vincular-estudante', verificarCsrf, adminController.vincularEstudanteMonitor);
router.delete('/monitores/:id/estudantes/:vinculoId', verificarCsrf, adminController.desvincularEstudanteMonitor);
router.delete('/monitores/:id/desvincular-estudante/:estudanteId', verificarCsrf, adminController.desvincularEstudanteMonitor);

module.exports = router;
