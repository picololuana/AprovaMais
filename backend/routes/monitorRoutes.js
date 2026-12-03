/**
 * monitorRoutes.js — Rotas do Painel Exclusivo de Monitor
 * Aprova+ | Acesso restrito com autenticação por sessão e perfil 'monitor'
 */

'use strict';

const express = require('express');
const router = express.Router();
const { autenticarUsuario, requerMonitor } = require('../middleware/auth');
const { verificarCsrf } = require('../middleware/csrf');
const monitorController = require('../controllers/monitorController');

// Todas as rotas de monitor exigem sessão ativa e perfil 'monitor'
router.use(autenticarUsuario);
router.use(requerMonitor);

// 1. Visão Geral
router.get('/visao-geral', monitorController.visaoGeral);

// 2. Dúvidas dos Estudantes
router.get('/duvidas', monitorController.listarDuvidas);
router.get('/duvidas/:id', monitorController.verDuvida);
router.post('/duvidas/:id/resposta', verificarCsrf, monitorController.responderDuvida);
router.post('/duvidas/:id/responder', verificarCsrf, monitorController.responderDuvida);

// 3. Estudantes Acompanhados (Acesso estrito aos vinculados)
router.get('/estudantes', monitorController.listarEstudantesAcompanhados);
router.get('/estudantes/:id', monitorController.detalhesEstudanteAcompanhado);

// 4. Redações (Critérios ENEM C1 a C5)
router.get('/redacoes', monitorController.listarRedacoes);
router.get('/redacoes/:id', monitorController.verRedacao);
router.post('/redacoes/:id/correcao', verificarCsrf, monitorController.corrigirRedacao);
router.post('/redacoes/:id/corrigir', verificarCsrf, monitorController.corrigirRedacao);

// 5. Agenda e Disponibilidade
router.get('/agenda', monitorController.obterAgenda);
router.post('/agenda', verificarCsrf, monitorController.salvarAgenda);
router.get('/atendimentos', monitorController.listarAtendimentos);
router.post('/atendimentos', verificarCsrf, monitorController.criarAtendimento);
router.patch('/atendimentos/:id/status', verificarCsrf, monitorController.atualizarStatusAtendimento);
router.post('/atendimentos/:id/status', verificarCsrf, monitorController.atualizarStatusAtendimento);

// 6. Notificações Pedagógicas
router.get('/notificacoes', monitorController.listarNotificacoes);
router.patch('/notificacoes/:id/lida', verificarCsrf, monitorController.marcarNotificacaoLida);
router.post('/notificacoes/:id/lida', verificarCsrf, monitorController.marcarNotificacaoLida);
router.post('/notificacoes/limpar', verificarCsrf, monitorController.limparNotificacoes);

// 7. Materiais de Apoio (Somente Leitura)
router.get('/materiais', monitorController.listarMateriaisApoio);

// 8. Perfil do Monitor
router.get('/perfil', monitorController.obterPerfil);
router.put('/perfil', verificarCsrf, monitorController.atualizarPerfil);
router.patch('/perfil', verificarCsrf, monitorController.atualizarPerfil);

module.exports = router;
