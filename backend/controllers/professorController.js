/**
 * professorController.js — Painel do Professor/Monitor
 * Aprova+ | Funcionalidades Pedagógicas
 */

const db = require('../services/jsonDatabase');

// ==========================================
// LISTAR TODAS AS DÚVIDAS (professor vê todas)
// ==========================================
async function listarDuvidas(req, res) {
    try {
        const { status, disciplina_id, page = 1, limit = 20 } = req.query;

        const [duvidas, disciplinas, usuarios] = await Promise.all([
            db.getTable('duvidas'),
            db.getTable('disciplinas'),
            db.getTable('usuarios')
        ]);

        const mapDisciplinas = new Map(disciplinas.map(d => [Number(d.id), d.nome]));
        const mapUsuarios = new Map(usuarios.map(u => [Number(u.id), { nome: u.nome, email: u.email }]));

        let resultado = [...duvidas];

        // Filtros opcionais
        if (disciplina_id) {
            resultado = resultado.filter(d => Number(d.disciplina_id) === Number(disciplina_id));
        }
        if (status) {
            const statusFiltro = String(status).toLowerCase();
            resultado = resultado.filter(d => {
                const s = (d.status || 'pendente').toLowerCase();
                return s === statusFiltro;
            });
        }

        // Ordenar: pendentes primeiro, depois por data descendente
        resultado.sort((a, b) => {
            const aRespondida = a.resposta && String(a.resposta).trim().length > 0;
            const bRespondida = b.resposta && String(b.resposta).trim().length > 0;
            if (aRespondida !== bRespondida) return aRespondida ? 1 : -1;
            return (b.data_criacao || '').localeCompare(a.data_criacao || '');
        });

        const total = resultado.length;
        const pageNum = Math.max(1, Number(page));
        const limitNum = Math.min(100, Math.max(1, Number(limit)));
        const offset = (pageNum - 1) * limitNum;
        const paginado = resultado.slice(offset, offset + limitNum);

        const enriquecido = paginado.map(d => {
            const isRespondida = d.resposta && String(d.resposta).trim().length > 0;
            const estudante = mapUsuarios.get(Number(d.usuario_id)) || {};
            const professor = d.professor_id ? mapUsuarios.get(Number(d.professor_id)) : null;
            return {
                id: d.id,
                usuario_id: d.usuario_id,
                estudante_nome: estudante.nome || 'Estudante',
                professor_id: d.professor_id || null,
                professor_nome: professor ? professor.nome : null,
                disciplina_id: d.disciplina_id,
                disciplina: mapDisciplinas.get(Number(d.disciplina_id)) || 'Geral',
                titulo: d.titulo,
                descricao: d.descricao,
                resposta: d.resposta || null,
                status: isRespondida ? 'Respondida' : 'Pendente',
                data_criacao: d.data_criacao,
                data_resposta: d.data_resposta || null
            };
        });

        res.json({
            sucesso: true,
            total,
            page: pageNum,
            limit: limitNum,
            total_paginas: Math.ceil(total / limitNum),
            duvidas: enriquecido,
            stats: {
                total,
                pendentes: duvidas.filter(d => !d.resposta || String(d.resposta).trim().length === 0).length,
                respondidas: duvidas.filter(d => d.resposta && String(d.resposta).trim().length > 0).length
            }
        });
    } catch (erro) {
        console.error('[professor] Erro ao listar dúvidas:', erro);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao listar dúvidas.' });
    }
}

// ==========================================
// RESPONDER DÚVIDA
// ==========================================
async function responderDuvida(req, res) {
    try {
        const { id } = req.params;
        const { resposta } = req.body;
        const professor = req.usuarioAutenticado;

        const idDuvida = Number(id);
        if (!idDuvida || isNaN(idDuvida)) {
            return res.status(400).json({ sucesso: false, mensagem: 'ID de dúvida inválido.' });
        }

        if (!resposta || String(resposta).trim().length === 0) {
            return res.status(400).json({ sucesso: false, mensagem: 'A resposta não pode ser vazia.' });
        }

        if (String(resposta).trim().length < 10) {
            return res.status(400).json({ sucesso: false, mensagem: 'A resposta deve ter pelo menos 10 caracteres.' });
        }

        const duvidas = await db.getTable('duvidas');
        const duvida = duvidas.find(d => Number(d.id) === idDuvida);

        if (!duvida) {
            return res.status(404).json({ sucesso: false, mensagem: 'Dúvida não encontrada.' });
        }

        const respostaLimpa = String(resposta).trim();
        const agora = new Date().toISOString();

        await db.updateWhere(
            'duvidas',
            d => Number(d.id) === idDuvida,
            d => ({
                ...d,
                resposta: respostaLimpa,
                professor_id: professor.id,
                status: 'Respondida',
                data_resposta: agora
            })
        );

        res.json({
            sucesso: true,
            mensagem: 'Dúvida respondida com sucesso!',
            duvida_id: idDuvida,
            professor_id: professor.id,
            data_resposta: agora
        });
    } catch (erro) {
        console.error('[professor] Erro ao responder dúvida:', erro);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao registrar resposta.' });
    }
}

// ==========================================
// LISTAR REDAÇÕES (professor vê todas)
// ==========================================
async function listarRedacoes(req, res) {
    try {
        const { status, page = 1, limit = 20 } = req.query;

        const [redacoes, usuarios] = await Promise.all([
            db.getTable('redacoes'),
            db.getTable('usuarios')
        ]);

        const mapUsuarios = new Map(usuarios.map(u => [Number(u.id), { nome: u.nome }]));

        let resultado = [...redacoes];

        // Filtro por status de correção
        if (status === 'pendente') {
            resultado = resultado.filter(r => r.nota === null || r.nota === undefined);
        } else if (status === 'corrigida') {
            resultado = resultado.filter(r => r.nota !== null && r.nota !== undefined);
        }

        // Mais recentes primeiro
        resultado.sort((a, b) => (b.data_envio || '').localeCompare(a.data_envio || ''));

        const total = resultado.length;
        const pageNum = Math.max(1, Number(page));
        const limitNum = Math.min(100, Math.max(1, Number(limit)));
        const offset = (pageNum - 1) * limitNum;
        const paginado = resultado.slice(offset, offset + limitNum);

        const enriquecido = paginado.map(r => {
            const estudante = mapUsuarios.get(Number(r.usuario_id)) || {};
            const foiCorrigida = r.nota !== null && r.nota !== undefined;
            return {
                id: r.id,
                usuario_id: r.usuario_id,
                estudante_nome: estudante.nome || 'Estudante',
                tema: r.tema,
                texto_preview: (r.texto || '').substring(0, 200) + ((r.texto || '').length > 200 ? '...' : ''),
                nota: r.nota !== undefined ? r.nota : null,
                feedback: r.feedback || null,
                status: foiCorrigida ? 'corrigida' : 'pendente',
                corrigida_por_professor: r.corrigida_por_professor || null,
                data_envio: r.data_envio,
                data_correcao: r.data_correcao || null
            };
        });

        res.json({
            sucesso: true,
            total,
            page: pageNum,
            limit: limitNum,
            total_paginas: Math.ceil(total / limitNum),
            redacoes: enriquecido,
            stats: {
                total,
                pendentes: redacoes.filter(r => r.nota === null || r.nota === undefined).length,
                corrigidas: redacoes.filter(r => r.nota !== null && r.nota !== undefined).length
            }
        });
    } catch (erro) {
        console.error('[professor] Erro ao listar redações:', erro);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao listar redações.' });
    }
}

// ==========================================
// VER REDAÇÃO COMPLETA
// ==========================================
async function verRedacao(req, res) {
    try {
        const { id } = req.params;
        const idRedacao = Number(id);

        if (!idRedacao || isNaN(idRedacao)) {
            return res.status(400).json({ sucesso: false, mensagem: 'ID de redação inválido.' });
        }

        const [redacoes, usuarios] = await Promise.all([
            db.getTable('redacoes'),
            db.getTable('usuarios')
        ]);

        const redacao = redacoes.find(r => Number(r.id) === idRedacao);
        if (!redacao) {
            return res.status(404).json({ sucesso: false, mensagem: 'Redação não encontrada.' });
        }

        const estudante = usuarios.find(u => Number(u.id) === Number(redacao.usuario_id));
        const foiCorrigida = redacao.nota !== null && redacao.nota !== undefined;

        let correcaoCompleta = null;
        if (redacao.correcao_completa) {
            try {
                correcaoCompleta = JSON.parse(redacao.correcao_completa);
            } catch (_) {
                correcaoCompleta = null;
            }
        }

        res.json({
            sucesso: true,
            redacao: {
                id: redacao.id,
                usuario_id: redacao.usuario_id,
                estudante_nome: estudante ? estudante.nome : 'Estudante',
                tema: redacao.tema,
                texto: redacao.texto,
                nota: redacao.nota !== undefined ? redacao.nota : null,
                feedback: redacao.feedback || null,
                correcao_detalhada: correcaoCompleta,
                status: foiCorrigida ? 'corrigida' : 'pendente',
                corrigida_por_professor: redacao.corrigida_por_professor || null,
                data_envio: redacao.data_envio,
                data_correcao: redacao.data_correcao || null
            }
        });
    } catch (erro) {
        console.error('[professor] Erro ao ver redação:', erro);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao buscar redação.' });
    }
}

// ==========================================
// CORRIGIR REDAÇÃO (correção manual pelo professor)
// ==========================================
async function corrigirRedacaoProfessor(req, res) {
    try {
        const { id } = req.params;
        const { nota, feedback, competencia1, competencia2, competencia3, competencia4, competencia5 } = req.body;
        const professor = req.usuarioAutenticado;

        const idRedacao = Number(id);
        if (!idRedacao || isNaN(idRedacao)) {
            return res.status(400).json({ sucesso: false, mensagem: 'ID de redação inválido.' });
        }

        // Validar nota (ENEM: 0 a 1000, múltiplo de 40 por competência)
        if (nota === undefined || nota === null) {
            return res.status(400).json({ sucesso: false, mensagem: 'A nota é obrigatória.' });
        }
        const notaNum = Number(nota);
        if (isNaN(notaNum) || notaNum < 0 || notaNum > 1000) {
            return res.status(400).json({ sucesso: false, mensagem: 'A nota deve ser um valor entre 0 e 1000.' });
        }

        if (!feedback || String(feedback).trim().length === 0) {
            return res.status(400).json({ sucesso: false, mensagem: 'O comentário/feedback é obrigatório.' });
        }
        if (String(feedback).trim().length < 20) {
            return res.status(400).json({ sucesso: false, mensagem: 'O feedback deve ter pelo menos 20 caracteres.' });
        }

        const redacoes = await db.getTable('redacoes');
        const redacao = redacoes.find(r => Number(r.id) === idRedacao);
        if (!redacao) {
            return res.status(404).json({ sucesso: false, mensagem: 'Redação não encontrada.' });
        }

        const agora = new Date().toISOString();

        // Monta correção detalhada (manual)
        const correcaoDetalhada = {
            tipo: 'manual',
            professor_id: professor.id,
            professor_nome: professor.nome,
            nota_total: notaNum,
            feedback: String(feedback).trim(),
            competencias: {
                c1: competencia1 !== undefined ? Number(competencia1) : null,
                c2: competencia2 !== undefined ? Number(competencia2) : null,
                c3: competencia3 !== undefined ? Number(competencia3) : null,
                c4: competencia4 !== undefined ? Number(competencia4) : null,
                c5: competencia5 !== undefined ? Number(competencia5) : null
            },
            data_correcao: agora
        };

        await db.updateWhere(
            'redacoes',
            r => Number(r.id) === idRedacao,
            r => ({
                ...r,
                nota: notaNum,
                feedback: String(feedback).trim(),
                correcao_completa: JSON.stringify(correcaoDetalhada),
                corrigida_por_professor: professor.id,
                data_correcao: agora
            })
        );

        res.json({
            sucesso: true,
            mensagem: 'Redação corrigida com sucesso!',
            redacao_id: idRedacao,
            nota: notaNum,
            professor_id: professor.id,
            data_correcao: agora
        });
    } catch (erro) {
        console.error('[professor] Erro ao corrigir redação:', erro);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao salvar correção.' });
    }
}

// ==========================================
// ACOMPANHAMENTO PEDAGÓGICO
// ==========================================
async function acompanhamentoPedagogico(req, res) {
    try {
        const [usuarios, respostas, questoes, redacoes, duvidas, disciplinas] = await Promise.all([
            db.getTable('usuarios'),
            db.getTable('respostas'),
            db.getTable('questoes'),
            db.getTable('redacoes'),
            db.getTable('duvidas'),
            db.getTable('disciplinas')
        ]);

        // Apenas estudantes
        const estudantes = usuarios.filter(u => {
            const tipo = (u.tipo || 'estudante').toLowerCase();
            return tipo === 'estudante';
        });

        const mapDisciplinas = new Map(disciplinas.map(d => [Number(d.id), d.nome]));

        // Indicadores por estudante
        const indicadores = estudantes.map(e => {
            const idE = Number(e.id);
            const respostasE = respostas.filter(r => Number(r.usuario_id) === idE);
            const acertos = respostasE.filter(r => r.acertou === true || r.acertou === 1 || r.acertou === 'true').length;
            const total = respostasE.length;
            const percentual = total > 0 ? Math.round((acertos / total) * 100) : null;

            const redacoesE = redacoes.filter(r => Number(r.usuario_id) === idE);
            const redacoesCorrigidas = redacoesE.filter(r => r.nota !== null && r.nota !== undefined);
            const notaMedia = redacoesCorrigidas.length > 0
                ? Math.round(redacoesCorrigidas.reduce((acc, r) => acc + Number(r.nota), 0) / redacoesCorrigidas.length)
                : null;

            const duvidasE = duvidas.filter(d => Number(d.usuario_id) === idE);
            const duvidasPendentes = duvidasE.filter(d => !d.resposta || String(d.resposta).trim().length === 0).length;

            return {
                id: idE,
                nome: e.nome,
                objetivo: e.objetivo || null,
                data_cadastro: e.data_cadastro,
                questoes_respondidas: total,
                acertos,
                percentual_acertos: percentual,
                redacoes_enviadas: redacoesE.length,
                redacoes_corrigidas: redacoesCorrigidas.length,
                nota_media_redacao: notaMedia,
                duvidas_enviadas: duvidasE.length,
                duvidas_pendentes: duvidasPendentes
            };
        });

        // Ordenar por maior número de questões respondidas
        indicadores.sort((a, b) => b.questoes_respondidas - a.questoes_respondidas);

        res.json({
            sucesso: true,
            total_estudantes: indicadores.length,
            resumo: {
                total_questoes_respondidas: respostas.length,
                total_redacoes: redacoes.length,
                total_duvidas: duvidas.length,
                duvidas_pendentes: duvidas.filter(d => !d.resposta || String(d.resposta).trim().length === 0).length
            },
            estudantes: indicadores
        });
    } catch (erro) {
        console.error('[professor] Erro no acompanhamento pedagógico:', erro);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao gerar acompanhamento pedagógico.' });
    }
}

module.exports = {
    listarDuvidas,
    responderDuvida,
    listarRedacoes,
    verRedacao,
    corrigirRedacaoProfessor,
    acompanhamentoPedagogico
};
