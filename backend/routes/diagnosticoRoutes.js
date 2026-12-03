// ============================================================
// diagnosticoRoutes.js — Rotas de Diagnóstico Adaptativo
// Aprova+ | Preparatório ENEM e Vestibulares
// Protegido por autenticação, CSRF e validação de propriedade
// ============================================================

const express = require('express');
const router = express.Router();
const diagnosticoController = require('../controllers/diagnosticoController');
const { autenticarUsuario, requerEstudante, verificarPropriedadeEstudante } = require('../middleware/auth');
const { verificarCsrf } = require('../middleware/csrf');

// Todas as rotas de diagnósticos exigem autenticação ativa
router.use(autenticarUsuario);

// Status de diagnóstico do estudante (exclusivo para estudantes)
router.get('/status', requerEstudante, verificarPropriedadeEstudante, diagnosticoController.verificarStatus);
router.get('/:usuario_id/status', requerEstudante, verificarPropriedadeEstudante, diagnosticoController.verificarStatus);

// Iniciar ou retomar diagnóstico (suporta forcar_novo no body)
router.post('/iniciar', requerEstudante, verificarPropriedadeEstudante, verificarCsrf, diagnosticoController.iniciarOuRetomar);
router.post('/:usuario_id/iniciar', requerEstudante, verificarPropriedadeEstudante, verificarCsrf, diagnosticoController.iniciarOuRetomar);

// Histórico de avaliações do estudante (registrado antes de /:diagnostico_id para evitar colisão de rota)
router.get('/historico', verificarPropriedadeEstudante, diagnosticoController.buscarHistorico);
router.get('/:usuario_id/historico', verificarPropriedadeEstudante, diagnosticoController.buscarHistorico);

// Comparação entre duas tentativas específicas
router.get('/:usuario_id/comparar/:diag_a/:diag_b', verificarPropriedadeEstudante, diagnosticoController.compararTentativas);

// Obter detalhes de uma tentativa (valida propriedade estrita)
router.get('/:diagnostico_id', verificarPropriedadeEstudante, diagnosticoController.obterDiagnostico);

// Registrar resposta individual (autosave seguro)
router.post('/:diagnostico_id/respostas', requerEstudante, verificarPropriedadeEstudante, verificarCsrf, diagnosticoController.registrarResposta);

// Concluir diagnóstico e calcular resultados
router.post('/:diagnostico_id/concluir', requerEstudante, verificarPropriedadeEstudante, verificarCsrf, diagnosticoController.concluirDiagnostico);

// Gerar ou re-tentar plano personalizado via IA
router.post('/:diagnostico_id/gerar-plano', requerEstudante, verificarPropriedadeEstudante, verificarCsrf, diagnosticoController.gerarPlanoIA);

module.exports = router;
