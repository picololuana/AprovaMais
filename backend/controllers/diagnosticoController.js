// ============================================================
// diagnosticoController.js — Controlador de Diagnóstico Adaptativo
// Aprova+ | Preparatório ENEM e Vestibulares
// Protegido por autenticação de sessão e validação de propriedade
// ============================================================

'use strict';

const diagnosticoService = require('../services/diagnosticoService');
const db = require('../services/jsonDatabase');

// ============================================================
// 1. STATUS DO DIAGNÓSTICO DO USUÁRIO
// GET /api/diagnosticos/:usuario_id/status ou GET /api/diagnosticos/status
// ============================================================
async function verificarStatus(req, res) {
    try {
        const idUsuario = req.usuarioAutenticado ? req.usuarioAutenticado.id : Number(req.params.usuario_id);

        if (req.params.usuario_id && req.usuarioAutenticado && req.usuarioAutenticado.tipo === 'estudante') {
            if (Number(req.params.usuario_id) !== idUsuario) {
                return res.status(403).json({
                    sucesso: false,
                    mensagem: 'Acesso negado: você não tem permissão para acessar o status de diagnóstico de outro usuário.'
                });
            }
        }

        const status = await diagnosticoService.verificarStatus(idUsuario);
        res.json({
            sucesso: true,
            ...status
        });
    } catch (erro) {
        console.error('[diagnosticoController.verificarStatus]', erro.message);
        res.status(erro.status || 500).json({
            sucesso: false,
            mensagem: erro.message || 'Erro ao verificar status do diagnóstico.'
        });
    }
}

// ============================================================
// 2. INICIAR OU RETOMAR TENTATIVA
// POST /api/diagnosticos/:usuario_id/iniciar ou POST /api/diagnosticos/iniciar
// Body: { forcar_novo?: boolean, horas_semana?: number }
// ============================================================
async function iniciarOuRetomar(req, res) {
    try {
        const idUsuario = req.usuarioAutenticado ? req.usuarioAutenticado.id : Number(req.params.usuario_id);

        if (req.params.usuario_id && req.usuarioAutenticado && req.usuarioAutenticado.tipo === 'estudante') {
            if (Number(req.params.usuario_id) !== idUsuario) {
                return res.status(403).json({
                    sucesso: false,
                    mensagem: 'Acesso negado: você não tem permissão para iniciar diagnóstico em nome de outro usuário.'
                });
            }
        }

        const { forcar_novo, horas_semana } = req.body || {};

        const diagnostico = await diagnosticoService.iniciarOuRetomar(idUsuario, {
            forcar_novo: !!forcar_novo,
            horas_semana
        });

        res.status(200).json({
            sucesso: true,
            mensagem: forcar_novo ? 'Nova tentativa de diagnóstico iniciada!' : 'Diagnóstico carregado com sucesso.',
            diagnostico
        });
    } catch (erro) {
        console.error('[diagnosticoController.iniciarOuRetomar]', erro.message);
        res.status(erro.status || 500).json({
            sucesso: false,
            mensagem: erro.message || 'Erro ao iniciar diagnóstico.'
        });
    }
}

// ============================================================
// 3. OBTER DETALHES DE UMA TENTATIVA
// GET /api/diagnosticos/:diagnostico_id
// ============================================================
async function obterDiagnostico(req, res) {
    try {
        const { diagnostico_id } = req.params;
        const idUsuario = req.usuarioAutenticado.id;

        const diagnostico = await diagnosticoService.obterDiagnostico(diagnostico_id, idUsuario);

        res.json({
            sucesso: true,
            diagnostico
        });
    } catch (erro) {
        console.error('[diagnosticoController.obterDiagnostico]', erro.message);
        res.status(erro.status || 500).json({
            sucesso: false,
            mensagem: erro.message || 'Erro ao buscar dados do diagnóstico.'
        });
    }
}

// ============================================================
// 4. REGISTRAR RESPOSTA (AUTOSAVE)
// POST /api/diagnosticos/:diagnostico_id/respostas
// Body: { questao_id, alternativa_selecionada }
// ============================================================
async function registrarResposta(req, res) {
    try {
        const { diagnostico_id } = req.params;
        const idUsuario = req.usuarioAutenticado.id;
        const { usuario_id, questao_id, alternativa_selecionada } = req.body || {};

        if (usuario_id && Number(usuario_id) !== idUsuario) {
            return res.status(403).json({
                sucesso: false,
                mensagem: 'Acesso negado: não é permitido registrar respostas em nome de outro usuário.'
            });
        }

        if (!questao_id || !alternativa_selecionada) {
            return res.status(400).json({
                sucesso: false,
                mensagem: 'Campos questao_id e alternativa_selecionada são obrigatórios.'
            });
        }

        const resultado = await diagnosticoService.registrarResposta(
            diagnostico_id,
            idUsuario,
            questao_id,
            alternativa_selecionada
        );

        res.json({
            sucesso: true,
            ...resultado
        });
    } catch (erro) {
        console.error('[diagnosticoController.registrarResposta]', erro.message);
        res.status(erro.status || 500).json({
            sucesso: false,
            mensagem: erro.message || 'Erro ao registrar resposta.'
        });
    }
}

// ============================================================
// 5. CONCLUIR DIAGNÓSTICO
// POST /api/diagnosticos/:diagnostico_id/concluir
// Body: { horas_semana?: number, objetivo?: string }
// ============================================================
async function concluirDiagnostico(req, res) {
    try {
        const { diagnostico_id } = req.params;
        const idUsuario = req.usuarioAutenticado.id;
        const { usuario_id, horas_semana, objetivo } = req.body || {};

        if (usuario_id && Number(usuario_id) !== idUsuario) {
            return res.status(403).json({
                sucesso: false,
                mensagem: 'Acesso negado: não é permitido concluir diagnósticos de outro usuário.'
            });
        }

        const resultado = await diagnosticoService.concluirDiagnostico(
            diagnostico_id,
            idUsuario,
            { horas_semana, objetivo }
        );

        res.json(resultado);
    } catch (erro) {
        console.error('[diagnosticoController.concluirDiagnostico]', erro.message);
        res.status(erro.status || 500).json({
            sucesso: false,
            mensagem: erro.message || 'Erro ao concluir diagnóstico.',
            faltando: erro.faltando || null
        });
    }
}

// ============================================================
// 6. HISTÓRICO DE TENTATIVAS
// GET /api/diagnosticos/:usuario_id/historico ou GET /api/diagnosticos/historico
// ============================================================
async function buscarHistorico(req, res) {
    try {
        const idUsuario = req.usuarioAutenticado ? req.usuarioAutenticado.id : Number(req.params.usuario_id);

        if (req.params.usuario_id && req.usuarioAutenticado && req.usuarioAutenticado.tipo === 'estudante') {
            if (Number(req.params.usuario_id) !== idUsuario) {
                return res.status(403).json({
                    sucesso: false,
                    mensagem: 'Acesso negado: você não tem permissão para consultar o histórico de outro usuário.'
                });
            }
        }

        const historico = await diagnosticoService.buscarHistorico(idUsuario);
        res.json(historico);
    } catch (erro) {
        console.error('[diagnosticoController.buscarHistorico]', erro.message);
        res.status(erro.status || 500).json({
            sucesso: false,
            mensagem: erro.message || 'Erro ao buscar histórico de diagnósticos.'
        });
    }
}

// ============================================================
// 7. COMPARAÇÃO ENTRE DUAS TENTATIVAS ESPECÍFICAS
// GET /api/diagnosticos/:usuario_id/comparar/:diag_a/:diag_b
// ============================================================
async function compararTentativas(req, res) {
    try {
        const idUsuario = req.usuarioAutenticado.id;
        const { usuario_id, diag_a, diag_b } = req.params;

        if (usuario_id && Number(usuario_id) !== idUsuario && req.usuarioAutenticado.tipo === 'estudante') {
            return res.status(403).json({
                sucesso: false,
                mensagem: 'Acesso negado: você não tem permissão para comparar dados de outro usuário.'
            });
        }

        const diagnosticos = await db.getTable('diagnosticos');
        const diagA = diagnosticos.find(d => Number(d.id) === Number(diag_a));
        const diagB = diagnosticos.find(d => Number(d.id) === Number(diag_b));

        if (!diagA || !diagB) {
            return res.status(404).json({
                sucesso: false,
                mensagem: 'Uma ou ambas as tentativas de diagnóstico não foram encontradas.'
            });
        }

        if (Number(diagA.usuario_id) !== idUsuario || Number(diagB.usuario_id) !== idUsuario) {
            return res.status(403).json({
                sucesso: false,
                mensagem: 'Acesso negado: uma das tentativas pertence a outro usuário.'
            });
        }

        const comparacao = diagnosticoService.calcularComparacaoTentativas(diagA, diagB);

        res.json({
            sucesso: true,
            comparacao
        });
    } catch (erro) {
        console.error('[diagnosticoController.compararTentativas]', erro.message);
        res.status(erro.status || 500).json({
            sucesso: false,
            mensagem: erro.message || 'Erro ao comparar tentativas.'
        });
    }
}

// ============================================================
// 8. GERAR OU RE-TENTAR PLANO PERSONALIZADO VIA IA
// POST /api/diagnosticos/:diagnostico_id/gerar-plano
// Body: { horas_semana?: number }
// ============================================================
async function gerarPlanoIA(req, res) {
    try {
        const { diagnostico_id } = req.params;
        const idUsuario = req.usuarioAutenticado.id;
        const { usuario_id, horas_semana } = req.body || {};

        if (usuario_id && Number(usuario_id) !== idUsuario) {
            return res.status(403).json({
                sucesso: false,
                mensagem: 'Acesso negado: não é permitido gerar plano para outro usuário.'
            });
        }

        const diagnosticos = await db.getTable('diagnosticos');
        const diag = diagnosticos.find(d => Number(d.id) === Number(diagnostico_id));

        if (!diag) {
            return res.status(404).json({
                sucesso: false,
                mensagem: 'Diagnóstico não encontrado.'
            });
        }

        if (Number(diag.usuario_id) !== idUsuario) {
            return res.status(403).json({
                sucesso: false,
                mensagem: 'Acesso negado: este diagnóstico pertence a outro usuário.'
            });
        }

        if (diag.status !== 'concluido' || !diag.resultado) {
            return res.status(400).json({
                sucesso: false,
                mensagem: 'O diagnóstico precisa estar concluído para gerar o plano.'
            });
        }

        const horas = Number(horas_semana) || Number(diag.horas_semana) || 15;
        const novoPlano = await diagnosticoService.gerarPlanoDiagnosticoComFallback({
            resultado: diag.resultado,
            horas_semanais: horas,
            objetivo: diag.objetivo_estudante || 'ENEM',
            numero_tentativa: diag.numero_tentativa
        });

        // Atualiza o plano no registro do diagnóstico
        await db.updateWhere(
            'diagnosticos',
            d => Number(d.id) === Number(diagnostico_id),
            item => ({ ...item, plano: novoPlano, horas_semana: horas })
        );

        res.json({
            sucesso: true,
            mensagem: 'Plano atualizado com sucesso!',
            plano: novoPlano
        });
    } catch (erro) {
        console.error('[diagnosticoController.gerarPlanoIA]', erro.message);
        res.status(500).json({
            sucesso: false,
            mensagem: erro.message || 'Erro ao gerar plano via IA.'
        });
    }
}

module.exports = {
    verificarStatus,
    iniciarOuRetomar,
    obterDiagnostico,
    registrarResposta,
    concluirDiagnostico,
    buscarHistorico,
    compararTentativas,
    gerarPlanoIA
};
