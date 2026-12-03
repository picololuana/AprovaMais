// ============================================================
// usuarioRoutes.js — Rotas dos Estudantes e Catálogo de Estudos
// Aprova+ | Preparatório ENEM e Vestibulares
// Protegido por autenticação, CSRF e validação de propriedade
// ============================================================

const express = require('express');
const router = express.Router();

const usuarioController = require('../controllers/usuarioController');
const diagnosticoRoutes = require('./diagnosticoRoutes');
const { autenticarUsuario, requerEstudante, verificarPropriedadeEstudante } = require('../middleware/auth');
const { verificarCsrf } = require('../middleware/csrf');

// Subrotas de diagnósticos (protegidas internamente por diagnosticoRoutes)
router.use('/diagnosticos', diagnosticoRoutes);

// ==========================================
// ROTAS PÚBLICAS / CADASTRO E LOGIN
// ==========================================
router.post('/cadastro', usuarioController.cadastrar);
router.post('/login', usuarioController.login);
// Solicitação pública de cadastro como monitor (sem autenticação prévia)
router.post('/solicitar-monitor', usuarioController.solicitarCadastroMonitor);
router.get('/monitor/status-solicitacao', usuarioController.consultarStatusSolicitacaoMonitor);

// Catálogo público de estudos
router.get('/disciplinas', usuarioController.listarDisciplinas);
router.get('/assuntos/:disciplina_id', usuarioController.listarAssuntos);
router.get('/sub-assuntos/:area_id', usuarioController.listarSubAssuntos);
router.get('/questoes/:assunto_id', usuarioController.listarQuestoes);
router.get('/quiz/questoes', usuarioController.buscarQuestoesQuiz);
router.get('/banco-questoes', usuarioController.listarBancoQuestoes);
router.get('/banco-questoes/:id/resposta', usuarioController.buscarRespostaBancoQuestao);

// ==========================================
// ROTAS PROTEGIDAS — DADOS PARTICULARES DO ESTUDANTE
// Exigem autenticação por sessão e validação de propriedade
// ==========================================

// Respostas de questões
router.post('/respostas', autenticarUsuario, requerEstudante, verificarPropriedadeEstudante, verificarCsrf, usuarioController.registrarResposta);
router.get('/respostas', autenticarUsuario, verificarPropriedadeEstudante, usuarioController.buscarRespostasEstudante);
router.get('/respostas/:usuario_id', autenticarUsuario, verificarPropriedadeEstudante, usuarioController.buscarRespostasEstudante);

// Desempenho e evolução
router.get('/desempenho', autenticarUsuario, verificarPropriedadeEstudante, usuarioController.buscarDesempenho);
router.get('/desempenho/:usuario_id', autenticarUsuario, verificarPropriedadeEstudante, usuarioController.buscarDesempenho);
router.get('/diagnostico/:usuario_id', autenticarUsuario, verificarPropriedadeEstudante, usuarioController.buscarDesempenho);
router.get('/evolucao', autenticarUsuario, verificarPropriedadeEstudante, usuarioController.buscarEvolucao);
router.get('/evolucao/:usuario_id', autenticarUsuario, verificarPropriedadeEstudante, usuarioController.buscarEvolucao);
router.get('/evolucao-redacoes', autenticarUsuario, verificarPropriedadeEstudante, usuarioController.buscarEvolucaoRedacoes);
router.get('/evolucao-redacoes/:usuario_id', autenticarUsuario, verificarPropriedadeEstudante, usuarioController.buscarEvolucaoRedacoes);

// Metas e Planos de estudo
router.post('/planos', autenticarUsuario, requerEstudante, verificarPropriedadeEstudante, verificarCsrf, usuarioController.criarPlano);
router.post('/planos/aplicar-adaptativo', autenticarUsuario, requerEstudante, verificarPropriedadeEstudante, verificarCsrf, usuarioController.aplicarPlanoAdaptativo);
router.get('/planos', autenticarUsuario, verificarPropriedadeEstudante, usuarioController.buscarPlanos);
router.get('/planos/:usuario_id', autenticarUsuario, verificarPropriedadeEstudante, usuarioController.buscarPlanos);
router.put('/planos/:nome_plano', autenticarUsuario, requerEstudante, verificarPropriedadeEstudante, verificarCsrf, usuarioController.editarPlano);
router.delete('/planos/:nome_plano', autenticarUsuario, requerEstudante, verificarPropriedadeEstudante, verificarCsrf, usuarioController.excluirPlano);

// Planejamento adaptativo e Recomendações
router.get('/planejamento-adaptativo', autenticarUsuario, verificarPropriedadeEstudante, usuarioController.buscarPlanejamentoAdaptativo);
router.get('/planejamento-adaptativo/:usuario_id', autenticarUsuario, verificarPropriedadeEstudante, usuarioController.buscarPlanejamentoAdaptativo);
router.get('/recomendacoes', autenticarUsuario, verificarPropriedadeEstudante, usuarioController.buscarRecomendacoes);
router.get('/recomendacoes/:usuario_id', autenticarUsuario, verificarPropriedadeEstudante, usuarioController.buscarRecomendacoes);

// Orientação com IA
router.post('/orientacao-ia', autenticarUsuario, requerEstudante, verificarPropriedadeEstudante, verificarCsrf, usuarioController.gerarOrientacaoIA);
router.post('/orientacao-ia/:usuario_id', autenticarUsuario, requerEstudante, verificarPropriedadeEstudante, verificarCsrf, usuarioController.gerarOrientacaoIA);
router.get('/orientacao-ia', autenticarUsuario, verificarPropriedadeEstudante, usuarioController.buscarOrientacaoIACache);
router.get('/orientacao-ia/:usuario_id', autenticarUsuario, verificarPropriedadeEstudante, usuarioController.buscarOrientacaoIACache);

// Redações
router.post('/redacoes', autenticarUsuario, requerEstudante, verificarPropriedadeEstudante, verificarCsrf, usuarioController.enviarRedacao);
router.get('/redacoes', autenticarUsuario, verificarPropriedadeEstudante, usuarioController.buscarRedacoes);
router.get('/redacoes/:usuario_id', autenticarUsuario, verificarPropriedadeEstudante, usuarioController.buscarRedacoes);
router.get('/redacao/:id', autenticarUsuario, usuarioController.buscarRedacaoIndividual);
router.post('/redacoes/:id/corrigir', autenticarUsuario, verificarCsrf, usuarioController.corrigirRedacao);

// Dúvidas
router.post('/duvidas', autenticarUsuario, requerEstudante, verificarPropriedadeEstudante, verificarCsrf, usuarioController.enviarDuvida);
router.get('/duvidas', autenticarUsuario, verificarPropriedadeEstudante, usuarioController.buscarDuvidas);
router.get('/duvidas/:usuario_id', autenticarUsuario, verificarPropriedadeEstudante, usuarioController.buscarDuvidas);

// ==========================================
// GAMIFICAÇÃO & FERRAMENTAS DE ESTUDO
// ==========================================
router.get('/xp', autenticarUsuario, verificarPropriedadeEstudante, usuarioController.buscarXpNivel);
router.get('/xp/:usuario_id', autenticarUsuario, verificarPropriedadeEstudante, usuarioController.buscarXpNivel);
router.post('/xp/conceder', autenticarUsuario, verificarPropriedadeEstudante, verificarCsrf, usuarioController.concederXpEndpoint);

router.get('/missoes', autenticarUsuario, verificarPropriedadeEstudante, usuarioController.buscarMissoes);
router.get('/missoes/:usuario_id', autenticarUsuario, verificarPropriedadeEstudante, usuarioController.buscarMissoes);

router.get('/conquistas', autenticarUsuario, verificarPropriedadeEstudante, usuarioController.buscarConquistas);
router.get('/conquistas/:usuario_id', autenticarUsuario, verificarPropriedadeEstudante, usuarioController.buscarConquistas);

router.get('/flashcards', autenticarUsuario, verificarPropriedadeEstudante, usuarioController.buscarFlashcards);
router.get('/flashcards/:usuario_id', autenticarUsuario, verificarPropriedadeEstudante, usuarioController.buscarFlashcards);
router.post('/flashcards', autenticarUsuario, requerEstudante, verificarPropriedadeEstudante, verificarCsrf, usuarioController.criarFlashcard);
router.post('/flashcards/revisar', autenticarUsuario, requerEstudante, verificarPropriedadeEstudante, verificarCsrf, usuarioController.revisarFlashcard);
router.delete('/flashcards/:id', autenticarUsuario, requerEstudante, verificarPropriedadeEstudante, verificarCsrf, usuarioController.excluirFlashcard);

router.get('/pomodoro', autenticarUsuario, verificarPropriedadeEstudante, usuarioController.buscarPomodoros);
router.get('/pomodoro/:usuario_id', autenticarUsuario, verificarPropriedadeEstudante, usuarioController.buscarPomodoros);
router.post('/pomodoro', autenticarUsuario, requerEstudante, verificarPropriedadeEstudante, verificarCsrf, usuarioController.registrarPomodoro);

router.post('/quiz/tentativa', autenticarUsuario, requerEstudante, verificarPropriedadeEstudante, verificarCsrf, usuarioController.registrarTentativaQuiz);

// Proteção expressa: estudantes não alteram perfil
router.all(['/perfil', '/:id/perfil', '/perfil/:id'], autenticarUsuario, (req, res) => {
    return res.status(403).json({
        sucesso: false,
        codigo: 'ACESSO_NEGADO_PERFIL',
        mensagem: 'Acesso negado: estudantes não têm permissão para alterar perfil ou privilégios de conta.'
    });
});


// ---- SUPORTE, RECLAMAÇÕES E SUGESTÕES DO ESTUDANTE ----
router.post('/suporte', autenticarUsuario, verificarPropriedadeEstudante, verificarCsrf, usuarioController.enviarSuporte);
router.get('/suporte/meus', autenticarUsuario, verificarPropriedadeEstudante, usuarioController.listarMeusChamadosSuporte);

module.exports = router;