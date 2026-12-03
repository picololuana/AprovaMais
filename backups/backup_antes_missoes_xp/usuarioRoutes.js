const express = require('express');
const router = express.Router();

const usuarioController = require('../controllers/usuarioController');

router.post('/cadastro', usuarioController.cadastrar);
router.post('/login', usuarioController.login);
router.get('/disciplinas', usuarioController.listarDisciplinas);
router.get('/assuntos/:disciplina_id', usuarioController.listarAssuntos);
router.get('/sub-assuntos/:area_id', usuarioController.listarSubAssuntos);
router.get('/questoes/:assunto_id', usuarioController.listarQuestoes);
router.post('/respostas', usuarioController.registrarResposta);
router.get('/desempenho/:usuario_id', usuarioController.buscarDesempenho);
router.get('/diagnostico/:usuario_id', usuarioController.buscarDesempenho);
router.get('/evolucao/:usuario_id', usuarioController.buscarEvolucao);
router.get('/evolucao-redacoes/:usuario_id', usuarioController.buscarEvolucaoRedacoes);
router.post('/planos', usuarioController.criarPlano);
router.post('/planos/aplicar-adaptativo', usuarioController.aplicarPlanoAdaptativo);
router.get('/planos/:usuario_id', usuarioController.buscarPlanos);
router.put('/planos/:nome_plano', usuarioController.editarPlano);
router.delete('/planos/:nome_plano', usuarioController.excluirPlano);
router.get('/planejamento-adaptativo/:usuario_id', usuarioController.buscarPlanejamentoAdaptativo);
router.get('/recomendacoes/:usuario_id', usuarioController.buscarRecomendacoes);
router.post('/orientacao-ia/:usuario_id', usuarioController.gerarOrientacaoIA);
router.get('/orientacao-ia/:usuario_id', usuarioController.buscarOrientacaoIACache);
router.post('/redacoes', usuarioController.enviarRedacao);
router.get('/redacoes/:usuario_id', usuarioController.buscarRedacoes);
router.post('/redacoes/:id/corrigir', usuarioController.corrigirRedacao);
router.post('/duvidas', usuarioController.enviarDuvida);
router.get('/duvidas/:usuario_id', usuarioController.buscarDuvidas);

// ==========================================
// GAMIFICAÇÃO
// ==========================================
router.get('/xp/:usuario_id', usuarioController.buscarXpNivel);
router.post('/xp/conceder', usuarioController.concederXpEndpoint);
router.get('/missoes/:usuario_id', usuarioController.buscarMissoes);
router.get('/conquistas/:usuario_id', usuarioController.buscarConquistas);
router.get('/flashcards/:usuario_id', usuarioController.buscarFlashcards);
router.post('/flashcards', usuarioController.criarFlashcard);
router.post('/flashcards/revisar', usuarioController.revisarFlashcard);
router.delete('/flashcards/:id', usuarioController.excluirFlashcard);
router.get('/pomodoro/:usuario_id', usuarioController.buscarPomodoros);
router.post('/pomodoro', usuarioController.registrarPomodoro);
router.get('/quiz/questoes', usuarioController.buscarQuestoesQuiz);
router.post('/quiz/tentativa', usuarioController.registrarTentativaQuiz);

module.exports = router;