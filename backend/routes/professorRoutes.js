/**
 * professorRoutes.js — Rotas do Professor/Monitor
 * Aprova+ | Todas protegidas por autenticação, perfil e CSRF
 */

const express = require('express');
const router = express.Router();
const { autenticarUsuario, requerProfessorOuAdmin } = require('../middleware/auth');
const { verificarCsrf } = require('../middleware/csrf');
const professorController = require('../controllers/professorController');

// Todas as rotas requerem autenticação + perfil de professor ou admin
router.use(autenticarUsuario);
router.use(requerProfessorOuAdmin);

// ---- DÚVIDAS ----
router.get('/duvidas', professorController.listarDuvidas);
router.post('/duvidas/:id/responder', verificarCsrf, professorController.responderDuvida);

// ---- REDAÇÕES ----
router.get('/redacoes', professorController.listarRedacoes);
router.get('/redacoes/:id', professorController.verRedacao);
router.post('/redacoes/:id/corrigir', verificarCsrf, professorController.corrigirRedacaoProfessor);

// ---- ACOMPANHAMENTO PEDAGÓGICO ----
router.get('/acompanhamento', professorController.acompanhamentoPedagogico);

module.exports = router;
