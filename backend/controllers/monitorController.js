/**
 * monitorController.js — Central de Operações do Monitor Pedagógico
 * Aprova+ | Gestão de Atendimentos, Dúvidas e Estudantes Acompanhados
 */

'use strict';

const db = require('../services/jsonDatabase');
const auditService = require('../services/auditService');
const bcrypt = require('bcrypt');

/**
 * Obtém os IDs das disciplinas de atuação do monitor logado
 */
async function obterDisciplinasAtuacaoMonitor(monitorId) {
    const usuarios = await db.getTable('usuarios');
    const monitor = usuarios.find(u => Number(u.id) === Number(monitorId));
    if (!monitor) return [];

    let disciplinas = [];
    if (Array.isArray(monitor.disciplinas_atuacao)) {
        disciplinas = monitor.disciplinas_atuacao.map(Number).filter(n => !isNaN(n));
    }

    // Também verifica se há vínculos em monitoria_estudantes
    const vinculos = await db.getTable('monitoria_estudantes');
    vinculos
        .filter(v => Number(v.monitor_id) === Number(monitorId) && v.disciplina_id)
        .forEach(v => {
            const dId = Number(v.disciplina_id);
            if (!disciplinas.includes(dId)) disciplinas.push(dId);
        });

    return disciplinas;
}

/**
 * 1. VISÃO GERAL DO MONITOR
 * GET /api/monitor/visao-geral
 */
async function visaoGeral(req, res) {
    try {
        const monitorId = req.usuarioAutenticado.id;
        const disciplinasAtuacao = await obterDisciplinasAtuacaoMonitor(monitorId);

        const [vinculos, duvidas, usuarios, disciplinas, redacoes, atendimentos] = await Promise.all([
            db.getTable('monitoria_estudantes'),
            db.getTable('duvidas'),
            db.getTable('usuarios'),
            db.getTable('disciplinas'),
            db.getTable('redacoes'),
            db.getTable('atendimentos')
        ]);

        const mapUsuarios = new Map(usuarios.map(u => [Number(u.id), u]));
        const mapDisciplinas = new Map(disciplinas.map(d => [Number(d.id), d.nome]));

        // Estudantes vinculados ao monitor
        const meusVinculos = vinculos.filter(v => Number(v.monitor_id) === monitorId && v.status !== 'inativo');
        const idsEstudantesAcompanhados = [...new Set(meusVinculos.map(v => Number(v.estudante_id)))];

        // Dúvidas que o monitor pode atender (de suas disciplinas ou de seus estudantes)
        const duvidasRelevantes = duvidas.filter(d => {
            const dDiscId = Number(d.disciplina_id);
            const dEstudanteId = Number(d.usuario_id);
            if (disciplinasAtuacao.length > 0 && disciplinasAtuacao.includes(dDiscId)) return true;
            if (idsEstudantesAcompanhados.includes(dEstudanteId)) return true;
            if (Number(d.monitor_id) === monitorId) return true;
            return false;
        });

        // Dúvidas respondidas especificamente por este monitor
        const respondidasPorMim = duvidas.filter(d =>
            (Number(d.monitor_id) === monitorId || Number(d.professor_id) === monitorId) &&
            d.resposta && String(d.resposta).trim().length > 0
        ).length;

        // Dúvidas pendentes da área do monitor
        const pendentesArea = duvidasRelevantes.filter(d =>
            !d.resposta || String(d.resposta).trim().length === 0
        ).length;

        // Redações elegíveis ao monitor (não atribuídas a outro monitor)
        const redacoesVisiveis = redacoes.filter(r => !r.monitor_id || Number(r.monitor_id) === monitorId);
        const redacoesPendentes = redacoesVisiveis.filter(r => r.nota === null || r.nota === undefined).length;
        const redacoesCorrigidas = redacoesVisiveis.filter(r => r.nota !== null && r.nota !== undefined).length;

        // 1. Últimas dúvidas recebidas (pendentes primeiro)
        const duvidasRecentes = duvidasRelevantes
            .filter(d => !d.resposta || String(d.resposta).trim().length === 0)
            .sort((a, b) => new Date(b.data_criacao || 0) - new Date(a.data_criacao || 0))
            .slice(0, 5)
            .map(d => {
                const est = mapUsuarios.get(Number(d.usuario_id)) || {};
                return {
                    id: d.id,
                    titulo: d.titulo,
                    descricao: d.descricao,
                    disciplina_id: d.disciplina_id,
                    disciplina_nome: mapDisciplinas.get(Number(d.disciplina_id)) || 'Geral',
                    estudante_nome: est.nome || 'Estudante',
                    data_criacao: d.data_criacao
                };
            });

        // 2. Últimas respostas enviadas pelo monitor
        const ultimasRespostas = duvidas
            .filter(d => (Number(d.monitor_id) === monitorId || Number(d.professor_id) === monitorId) && d.resposta)
            .sort((a, b) => new Date(b.data_resposta || 0) - new Date(a.data_resposta || 0))
            .slice(0, 5)
            .map(d => {
                const est = mapUsuarios.get(Number(d.usuario_id)) || {};
                return {
                    id: d.id,
                    titulo: d.titulo,
                    resposta: d.resposta,
                    estudante_nome: est.nome || 'Estudante',
                    disciplina_nome: mapDisciplinas.get(Number(d.disciplina_id)) || 'Geral',
                    data_resposta: d.data_resposta
                };
            });

        // 3. Redações recebidas recentes
        const redacoesRecentes = redacoesVisiveis
            .slice()
            .sort((a, b) => new Date(b.data_envio || 0) - new Date(a.data_envio || 0))
            .slice(0, 5)
            .map(r => {
                const est = mapUsuarios.get(Number(r.usuario_id)) || {};
                return {
                    id: r.id,
                    tema: r.tema,
                    estudante_nome: est.nome || 'Estudante',
                    status: (r.nota !== null && r.nota !== undefined) ? 'corrigida' : 'pendente',
                    nota: r.nota,
                    data_envio: r.data_envio
                };
            });

        // 4. Próximos atendimentos agendados
        const agoraIso = new Date().toISOString();
        const meusAtendimentos = (atendimentos || []).filter(a => Number(a.monitor_id) === monitorId);
        const proximosAtendimentos = meusAtendimentos
            .filter(a => a.status === 'agendado')
            .sort((a, b) => new Date(a.data_agendada || a.data || 0) - new Date(b.data_agendada || b.data || 0))
            .slice(0, 5)
            .map(a => {
                const est = mapUsuarios.get(Number(a.estudante_id)) || {};
                return {
                    id: a.id,
                    estudante_id: a.estudante_id,
                    estudante_nome: est.nome || a.estudante_nome || 'Estudante',
                    disciplina_nome: mapDisciplinas.get(Number(a.disciplina_id)) || 'Geral',
                    data_agendada: a.data_agendada || a.data,
                    horario: a.horario || 'Horário a combinar',
                    modalidade: a.modalidade || 'Online',
                    status: a.status
                };
            });

        // Lista resumida de estudantes acompanhados
        const estudantesResumo = idsEstudantesAcompanhados.slice(0, 5).map(estId => {
            const est = mapUsuarios.get(estId) || {};
            const duvidasEst = duvidas.filter(d => Number(d.usuario_id) === estId).length;
            return {
                id: estId,
                nome: est.nome || 'Estudante',
                email: est.email || '',
                total_duvidas: duvidasEst
            };
        });

        // Detalhes das disciplinas de atuação
        const disciplinasDetalhes = disciplinasAtuacao.map(dId => ({
            id: dId,
            nome: mapDisciplinas.get(dId) || `Disciplina #${dId}`
        }));

        const payloadVisao = {
            monitor: {
                id: req.usuarioAutenticado.id,
                nome: req.usuarioAutenticado.nome,
                email: req.usuarioAutenticado.email
            },
            kpis: {
                total_estudantes: idsEstudantesAcompanhados.length,
                alunos_vinculados: idsEstudantesAcompanhados.length,
                total_duvidas_recebidas: duvidasRelevantes.length,
                total_duvidas_respondidas: respondidasPorMim,
                duvidas_respondidas: respondidasPorMim,
                duvidas_pendentes: pendentesArea,
                redacoes_aguardando: redacoesPendentes,
                redacoes_corrigidas: redacoesCorrigidas
            },
            stats: {
                estudantes_acompanhados: idsEstudantesAcompanhados.length,
                duvidas_recebidas: duvidasRelevantes.length,
                duvidas_respondidas: respondidasPorMim,
                atendimentos_pendentes: pendentesArea,
                redacoes_pendentes: redacoesPendentes,
                redacoes_corrigidas: redacoesCorrigidas
            },
            atividades_recentes: {
                duvidas_recentes: duvidasRecentes,
                ultimas_respostas: ultimasRespostas,
                redacoes_recebidas: redacoesRecentes,
                proximos_atendimentos: proximosAtendimentos
            },
            duvidas_recentes: duvidasRecentes,
            ultimas_respostas: ultimasRespostas,
            redacoes_recentes: redacoesRecentes,
            proximos_atendimentos: proximosAtendimentos,
            estudantes_recentes: estudantesResumo,
            disciplinas_atuacao: disciplinasDetalhes
        };

        res.json({
            sucesso: true,
            dados: payloadVisao,
            ...payloadVisao
        });

    } catch (erro) {
        console.error('[monitor] Erro na visão geral:', erro);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao carregar visão geral do monitor.' });
    }
}

/**
 * 2. LISTAGEM DE DÚVIDAS DOS ESTUDANTES
 * GET /api/monitor/duvidas
 */
async function listarDuvidas(req, res) {
    try {
        const monitorId = req.usuarioAutenticado.id;
        const { status, disciplina_id, busca, page = 1, limit = 15 } = req.query;

        const disciplinasAtuacao = await obterDisciplinasAtuacaoMonitor(monitorId);

        const [vinculos, duvidas, usuarios, disciplinas] = await Promise.all([
            db.getTable('monitoria_estudantes'),
            db.getTable('duvidas'),
            db.getTable('usuarios'),
            db.getTable('disciplinas')
        ]);

        const mapUsuarios = new Map(usuarios.map(u => [Number(u.id), u]));
        const mapDisciplinas = new Map(disciplinas.map(d => [Number(d.id), d.nome]));

        const meusVinculos = vinculos.filter(v => Number(v.monitor_id) === monitorId && v.status !== 'inativo');
        const idsEstudantesAcompanhados = [...new Set(meusVinculos.map(v => Number(v.estudante_id)))];

        // Filtra dúvidas pertinentes ao escopo do monitor
        let resultado = duvidas.filter(d => {
            const dDiscId = Number(d.disciplina_id);
            const dEstudanteId = Number(d.usuario_id);
            if (disciplinasAtuacao.length > 0 && disciplinasAtuacao.includes(dDiscId)) return true;
            if (idsEstudantesAcompanhados.includes(dEstudanteId)) return true;
            if (Number(d.monitor_id) === monitorId) return true;
            return false;
        });

        // Filtro por status
        if (status) {
            const st = String(status).toLowerCase().trim();
            resultado = resultado.filter(d => {
                const isResp = d.resposta && String(d.resposta).trim().length > 0;
                if (st === 'pendente') return !isResp;
                if (st === 'respondida') return isResp;
                return true;
            });
        }

        // Filtro por disciplina
        if (disciplina_id) {
            resultado = resultado.filter(d => Number(d.disciplina_id) === Number(disciplina_id));
        }

        // Filtro de busca textual
        if (busca) {
            const termo = String(busca).toLowerCase().trim();
            resultado = resultado.filter(d => {
                const est = mapUsuarios.get(Number(d.usuario_id));
                const nomeAluno = est ? (est.nome || '').toLowerCase() : '';
                return (
                    (d.titulo || '').toLowerCase().includes(termo) ||
                    (d.descricao || '').toLowerCase().includes(termo) ||
                    nomeAluno.includes(termo)
                );
            });
        }

        // Ordenação: Pendentes primeiro, depois por data mais recente
        resultado.sort((a, b) => {
            const aResp = a.resposta && String(a.resposta).trim().length > 0;
            const bResp = b.resposta && String(b.resposta).trim().length > 0;
            if (aResp !== bResp) return aResp ? 1 : -1;
            return new Date(b.data_criacao || 0) - new Date(a.data_criacao || 0);
        });

        const total = resultado.length;
        const pageNum = Math.max(1, Number(page));
        const limitNum = Math.min(50, Math.max(1, Number(limit)));
        const offset = (pageNum - 1) * limitNum;
        const paginado = resultado.slice(offset, offset + limitNum);

        const enriquecido = paginado.map(d => {
            const isResp = d.resposta && String(d.resposta).trim().length > 0;
            const est = mapUsuarios.get(Number(d.usuario_id)) || {};
            let respNome = null;
            if (d.monitor_id) {
                const m = mapUsuarios.get(Number(d.monitor_id));
                respNome = m ? m.nome : d.respondido_por_nome || 'Monitor';
            } else if (d.professor_id) {
                const p = mapUsuarios.get(Number(d.professor_id));
                respNome = p ? p.nome : 'Professor';
            }

            return {
                id: d.id,
                usuario_id: d.usuario_id,
                estudante_nome: est.nome || 'Estudante',
                estudante_email: est.email || '',
                disciplina_id: d.disciplina_id,
                disciplina_nome: mapDisciplinas.get(Number(d.disciplina_id)) || 'Geral',
                titulo: d.titulo,
                descricao: d.descricao,
                resposta: d.resposta || null,
                historico_respostas: Array.isArray(d.historico_respostas) ? d.historico_respostas : (
                    d.resposta ? [{
                        autor_id: d.monitor_id || d.professor_id || null,
                        autor_nome: respNome || 'Monitor',
                        texto: d.resposta,
                        data: d.data_resposta || null
                    }] : []
                ),
                status: isResp ? 'Respondida' : 'Pendente',
                data_criacao: d.data_criacao,
                data_resposta: d.data_resposta || null,
                respondido_por_nome: respNome,
                ehMeuEstudante: idsEstudantesAcompanhados.includes(Number(d.usuario_id))
            };
        });

        res.json({
            sucesso: true,
            total,
            page: pageNum,
            limit: limitNum,
            total_paginas: Math.ceil(total / limitNum) || 1,
            dados: enriquecido,
            duvidas: enriquecido
        });

    } catch (erro) {
        console.error('[monitor] Erro ao listar dúvidas:', erro);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao listar dúvidas dos estudantes.' });
    }
}

/**
 * Verifica se uma dúvida pertence ao escopo de autorização do monitor.
 */
async function monitorPodeAcessarDuvida(monitorId, duvida) {
    const [disciplinasAtuacao, vinculos] = await Promise.all([
        obterDisciplinasAtuacaoMonitor(monitorId),
        db.getTable('monitoria_estudantes')
    ]);
    const idsEstudantes = vinculos
        .filter(v => Number(v.monitor_id) === Number(monitorId) && v.status !== 'inativo')
        .map(v => Number(v.estudante_id));

    if (disciplinasAtuacao.includes(Number(duvida.disciplina_id))) return true;
    if (idsEstudantes.includes(Number(duvida.usuario_id))) return true;
    if (Number(duvida.monitor_id) === Number(monitorId)) return true;
    return false;
}

/**
 * 3. DETALHES DE UMA DÚVIDA
 * GET /api/monitor/duvidas/:id
 */
async function verDuvida(req, res) {
    try {
        const monitorId = req.usuarioAutenticado.id;
        const idDuvida = Number(req.params.id);
        const [duvidas, usuarios, disciplinas] = await Promise.all([
            db.getTable('duvidas'),
            db.getTable('usuarios'),
            db.getTable('disciplinas')
        ]);

        const duvida = duvidas.find(d => Number(d.id) === idDuvida);
        if (!duvida) {
            return res.status(404).json({ sucesso: false, mensagem: 'Dúvida não encontrada.' });
        }

        const autorizado = await monitorPodeAcessarDuvida(monitorId, duvida);
        if (!autorizado) {
            return res.status(403).json({
                sucesso: false,
                mensagem: 'Acesso negado: esta dúvida está fora das suas disciplinas e alunos vinculados.'
            });
        }

        const mapUsuarios = new Map(usuarios.map(u => [Number(u.id), u]));
        const mapDisciplinas = new Map(disciplinas.map(d => [Number(d.id), d.nome]));

        const estudante = mapUsuarios.get(Number(duvida.usuario_id)) || {};
        let respondidoPor = null;
        if (duvida.monitor_id) {
            const m = mapUsuarios.get(Number(duvida.monitor_id));
            respondidoPor = m ? m.nome : duvida.respondido_por_nome;
        } else if (duvida.professor_id) {
            const p = mapUsuarios.get(Number(duvida.professor_id));
            respondidoPor = p ? p.nome : 'Professor';
        }

        const historicoRespostas = Array.isArray(duvida.historico_respostas)
            ? duvida.historico_respostas
            : (duvida.resposta ? [{
                autor_id: duvida.monitor_id || duvida.professor_id || null,
                autor_nome: respondidoPor || 'Monitor',
                texto: duvida.resposta,
                data: duvida.data_resposta || null
            }] : []);

        const duvidaObj = {
            id: duvida.id,
            usuario_id: duvida.usuario_id,
            estudante_nome: estudante.nome || 'Estudante',
            estudante_email: estudante.email || '',
            disciplina_id: duvida.disciplina_id,
            disciplina_nome: mapDisciplinas.get(Number(duvida.disciplina_id)) || 'Geral',
            titulo: duvida.titulo,
            descricao: duvida.descricao,
            resposta: duvida.resposta || null,
            historico_respostas: historicoRespostas,
            status: (duvida.resposta && String(duvida.resposta).trim().length > 0) ? 'respondida' : 'pendente',
            data_criacao: duvida.data_criacao,
            data_resposta: duvida.data_resposta || null,
            respondido_por_nome: respondidoPor
        };

        res.json({
            sucesso: true,
            dados: duvidaObj,
            duvida: duvidaObj
        });

    } catch (erro) {
        console.error('[monitor] Erro ao obter detalhes da dúvida:', erro);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao buscar detalhes da dúvida.' });
    }
}

/**
 * 4. RESPONDER DÚVIDA DO ESTUDANTE
 * POST /api/monitor/duvidas/:id/resposta
 */
async function responderDuvida(req, res) {
    try {
        const idDuvida = Number(req.params.id);
        const { resposta } = req.body || {};
        const monitor = req.usuarioAutenticado;

        if (!resposta || String(resposta).trim().length < 5) {
            return res.status(400).json({
                sucesso: false,
                mensagem: 'A resposta pedagógica deve conter pelo menos 5 caracteres explicativos.'
            });
        }

        const duvidas = await db.getTable('duvidas');
        const duvidaIndex = duvidas.findIndex(d => Number(d.id) === idDuvida);

        if (duvidaIndex === -1) {
            return res.status(404).json({ sucesso: false, mensagem: 'Dúvida não encontrada.' });
        }

        const duvidaAtual = duvidas[duvidaIndex];

        const autorizado = await monitorPodeAcessarDuvida(monitor.id, duvidaAtual);
        if (!autorizado) {
            return res.status(403).json({
                sucesso: false,
                mensagem: 'Acesso negado: você não possui autorização para responder dúvidas fora da sua área de atuação.'
            });
        }

        const agora = new Date().toISOString();
        const textoLimpo = String(resposta).trim();

        const historicoExistente = Array.isArray(duvidaAtual.historico_respostas)
            ? [...duvidaAtual.historico_respostas]
            : (duvidaAtual.resposta ? [{
                autor_id: duvidaAtual.monitor_id || duvidaAtual.professor_id || null,
                autor_nome: duvidaAtual.respondido_por_nome || 'Equipe Pedagógica',
                autor_tipo: duvidaAtual.monitor_id ? 'monitor' : 'professor',
                texto: duvidaAtual.resposta,
                data: duvidaAtual.data_resposta || null
            }] : []);

        historicoExistente.push({
            autor_id: monitor.id,
            autor_nome: monitor.nome,
            autor_tipo: 'monitor',
            texto: textoLimpo,
            data: agora
        });

        const duvidaAtualizada = {
            ...duvidaAtual,
            resposta: textoLimpo,
            historico_respostas: historicoExistente,
            status: 'respondida',
            monitor_id: monitor.id,
            respondido_por_nome: monitor.nome,
            data_resposta: agora
        };

        await db.updateWhere('duvidas', d => Number(d.id) === idDuvida, () => duvidaAtualizada);

        // Notificar o estudante
        try {
            await db.insert('notificacoes', {
                usuario_id: Number(duvidaAtual.usuario_id),
                titulo: 'Sua dúvida foi respondida!',
                mensagem: `O monitor ${monitor.nome} respondeu à sua dúvida "${duvidaAtual.titulo}".`,
                tipo: 'duvida',
                lida: false,
                link: '/duvidas.html',
                data_criacao: agora
            });
        } catch (_) { }

        // Registro em auditoria
        try {
            await auditService.registrarAuditoria({
                usuario_id: monitor.id,
                admin_nome: monitor.nome,
                acao: 'RESPOSTA_DUVIDA_MONITOR',
                detalhes: `Monitor respondeu à dúvida #${idDuvida} ("${duvidaAtual.titulo}") do estudante ID ${duvidaAtual.usuario_id}`,
                resultado: 'sucesso',
                ip: req.ip
            });
        } catch (_) { }

        res.json({
            sucesso: true,
            mensagem: 'Resposta registrada com sucesso! O estudante já pode visualizá-la.',
            dados: duvidaAtualizada,
            duvida: duvidaAtualizada
        });

    } catch (erro) {
        console.error('[monitor] Erro ao responder dúvida:', erro);
        res.status(500).json({ sucesso: false, mensagem: 'Erro interno ao salvar resposta.' });
    }
}

/**
 * 5. ESTUDANTES ACOMPANHADOS
 * GET /api/monitor/estudantes
 * Retorna ESTRITAMENTE os estudantes vinculados ao monitor logado (privacidade e isolamento).
 */
async function listarEstudantesAcompanhados(req, res) {
    try {
        const monitorId = req.usuarioAutenticado.id;
        const [vinculos, usuarios, duvidas, disciplinas, atendimentos, respostas, redacoes] = await Promise.all([
            db.getTable('monitoria_estudantes'),
            db.getTable('usuarios'),
            db.getTable('duvidas'),
            db.getTable('disciplinas'),
            db.getTable('atendimentos'),
            db.getTable('respostas'),
            db.getTable('redacoes')
        ]);

        const mapUsuarios = new Map(usuarios.map(u => [Number(u.id), u]));
        const mapDisciplinas = new Map(disciplinas.map(d => [Number(d.id), d.nome]));

        // Filtra estritamente vínculos ativos do monitor logado
        const meusVinculos = vinculos.filter(v => Number(v.monitor_id) === monitorId && v.status !== 'inativo');

        const estudantesEnriquecidos = meusVinculos.map(v => {
            const estId = Number(v.estudante_id);
            const est = mapUsuarios.get(estId) || {};
            const duvidasEst = duvidas.filter(d => Number(d.usuario_id) === estId);
            const respondidasPeloMonitor = duvidasEst.filter(d => Number(d.monitor_id) === monitorId && d.resposta).length;

            const atendimentosEst = (atendimentos || []).filter(a => Number(a.monitor_id) === monitorId && Number(a.estudante_id) === estId);
            const atendimentosRealizados = atendimentosEst.filter(a => a.status === 'realizado').length;

            const respostasEst = (respostas || []).filter(r => Number(r.usuario_id) === estId);
            const acertosEst = respostasEst.filter(r => r.acertou === true || r.acertou === 1 || r.acertou === 'true').length;
            const percentualAcertos = respostasEst.length > 0 ? Math.round((acertosEst / respostasEst.length) * 100) : null;

            const redacoesEst = (redacoes || []).filter(r => Number(r.usuario_id) === estId);
            const redacoesCorrigidas = redacoesEst.filter(r => r.nota !== null && r.nota !== undefined);
            const mediaRedacoes = redacoesCorrigidas.length > 0
                ? Math.round(redacoesCorrigidas.reduce((acc, r) => acc + Number(r.nota), 0) / redacoesCorrigidas.length)
                : null;

            return {
                id: estId,
                vinculo_id: v.id,
                estudante_id: estId,
                nome: est.nome || 'Estudante',
                email: est.email || '',
                disciplina_id: v.disciplina_id || null,
                disciplina_nome: v.disciplina_id ? (mapDisciplinas.get(Number(v.disciplina_id)) || 'Geral') : 'Geral',
                status_acompanhamento: v.status || 'ativo',
                data_inicio: v.data_inicio || v.data_criacao || null,
                observacoes: v.observacoes || '',
                total_duvidas: duvidasEst.length,
                duvidas_atendidas: respondidasPeloMonitor,
                atendimentos_realizados: atendimentosRealizados,
                total_atendimentos: atendimentosEst.length,
                questoes_respondidas: respostasEst.length,
                percentual_acertos: percentualAcertos,
                redacoes_enviadas: redacoesEst.length,
                media_redacoes: mediaRedacoes
            };
        });

        res.json({
            sucesso: true,
            total: estudantesEnriquecidos.length,
            dados: estudantesEnriquecidos,
            estudantes: estudantesEnriquecidos
        });

    } catch (erro) {
        console.error('[monitor] Erro ao listar estudantes acompanhados:', erro);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao listar estudantes acompanhados.' });
    }
}

/**
 * 6. MATERIAIS DE APOIO (CONSULTA DAS DISCIPLINAS DO MONITOR)
 * GET /api/monitor/materiais
 * Reutiliza os conteúdos oficiais da plataforma, permitindo apenas consulta (somente leitura).
 */
async function listarMateriaisApoio(req, res) {
    try {
        const monitorId = req.usuarioAutenticado.id;
        const disciplinasAtuacao = await obterDisciplinasAtuacaoMonitor(monitorId);

        const [conteudos, disciplinas, assuntos] = await Promise.all([
            db.getTable('conteudos'),
            db.getTable('disciplinas'),
            db.getTable('assuntos')
        ]);

        let disciplinasDoMonitor = disciplinas;
        if (disciplinasAtuacao.length > 0) {
            disciplinasDoMonitor = disciplinas.filter(d => disciplinasAtuacao.includes(Number(d.id)));
        }

        const materiaisEnriquecidos = disciplinasDoMonitor.map(d => {
            const assuntosDaDisc = assuntos.filter(a => Number(a.disciplina_id) === Number(d.id));
            const conteudosDaDisc = conteudos.filter(c => Number(c.disciplina_id) === Number(d.id));
            return {
                id: d.id,
                nome: d.nome,
                assuntos: assuntosDaDisc.map(a => ({ id: a.id, nome: a.nome })),
                conteudos: conteudosDaDisc
            };
        });

        res.json({
            sucesso: true,
            total: materiaisEnriquecidos.length,
            dados: materiaisEnriquecidos,
            materiais: materiaisEnriquecidos
        });

    } catch (erro) {
        console.error('[monitor] Erro ao listar materiais de apoio:', erro);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao listar materiais de apoio.' });
    }
}

/**
 * 7. PERFIL DO MONITOR
 * GET /api/monitor/perfil
 */
async function obterPerfil(req, res) {
    try {
        const monitorId = req.usuarioAutenticado.id;
        const [usuarios, disciplinas, duvidas, vinculos] = await Promise.all([
            db.getTable('usuarios'),
            db.getTable('disciplinas'),
            db.getTable('duvidas'),
            db.getTable('monitoria_estudantes')
        ]);

        const monitor = usuarios.find(u => Number(u.id) === monitorId);
        if (!monitor) {
            return res.status(404).json({ sucesso: false, mensagem: 'Perfil de monitor não encontrado.' });
        }

        const mapDisciplinas = new Map(disciplinas.map(d => [Number(d.id), d.nome]));
        const disciplinasAtuacao = Array.isArray(monitor.disciplinas_atuacao)
            ? monitor.disciplinas_atuacao.map(Number).filter(n => !isNaN(n))
            : [];

        const disciplinasFormatadas = disciplinasAtuacao.map(id => ({
            id,
            nome: mapDisciplinas.get(id) || `Disciplina #${id}`
        }));

        const totalAtendimentos = duvidas.filter(d => Number(d.monitor_id) === monitorId && d.resposta).length;
        const totalEstudantes = vinculos.filter(v => Number(v.monitor_id) === monitorId && v.status !== 'inativo').length;

        const perfilObj = {
            id: monitor.id,
            nome: monitor.nome,
            email: monitor.email,
            tipo: 'monitor',
            disciplinas_atuacao: disciplinasFormatadas,
            disciplinas_ids: disciplinasAtuacao,
            disciplinas_detalhes: disciplinasFormatadas,
            apresentacao: monitor.apresentacao ?? monitor.apresentacao_pessoal ?? '',
            apresentacao_pessoal: monitor.apresentacao ?? monitor.apresentacao_pessoal ?? '',
            experiencia: monitor.experiencia || '',
            disponibilidade: monitor.disponibilidade || '',
            data_cadastro: monitor.data_cadastro || null,
            total_atendimentos: totalAtendimentos,
            total_estudantes: totalEstudantes
        };

        res.json({
            sucesso: true,
            dados: perfilObj,
            usuario: perfilObj
        });

    } catch (erro) {
        console.error('[monitor] Erro ao obter perfil:', erro);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao consultar perfil do monitor.' });
    }
}

/**
 * 8. ATUALIZAR PERFIL DO MONITOR
 * PUT /api/monitor/perfil
 */
async function atualizarPerfil(req, res) {
    try {
        const monitorId = req.usuarioAutenticado.id;
        const {
            nome,
            apresentacao,
            apresentacao_pessoal,
            experiencia,
            disponibilidade,
            disciplinas_atuacao,
            senhaAtual,
            novaSenha
        } = req.body || {};

        const [usuarios, disciplinasDb] = await Promise.all([
            db.getTable('usuarios'),
            db.getTable('disciplinas')
        ]);
        const monitorIndex = usuarios.findIndex(u => Number(u.id) === monitorId);

        if (monitorIndex === -1) {
            return res.status(404).json({ sucesso: false, mensagem: 'Monitor não encontrado.' });
        }

        const monitor = usuarios[monitorIndex];
        const dadosAtualizados = { ...monitor };

        if (nome !== undefined) {
            if (String(nome).trim().length < 2) {
                return res.status(400).json({ sucesso: false, mensagem: 'O nome deve ter no mínimo 2 caracteres.' });
            }
            dadosAtualizados.nome = String(nome).trim();
        }
        const textoApresentacao = apresentacao !== undefined ? apresentacao : apresentacao_pessoal;
        if (textoApresentacao !== undefined) {
            const limpa = String(textoApresentacao).trim();
            dadosAtualizados.apresentacao = limpa;
            dadosAtualizados.apresentacao_pessoal = limpa;
        }
        if (experiencia !== undefined) {
            dadosAtualizados.experiencia = String(experiencia).trim();
        }
        if (disponibilidade !== undefined) {
            dadosAtualizados.disponibilidade = String(disponibilidade).trim();
        }
        if (Array.isArray(disciplinas_atuacao)) {
            const idsValidos = new Set(disciplinasDb.map(d => Number(d.id)));
            const filtradas = [...new Set(disciplinas_atuacao.map(Number).filter(n => !isNaN(n) && idsValidos.has(n)))];
            if (filtradas.length === 0) {
                return res.status(400).json({ sucesso: false, mensagem: 'Selecione ao menos uma disciplina válida de atuação.' });
            }
            dadosAtualizados.disciplinas_atuacao = filtradas;
        }

        // Troca de senha segura
        if (req.body.senha || novaSenha) {
            const senhaAlvo = req.body.senha || novaSenha;
            if (novaSenha && !senhaAtual) {
                return res.status(400).json({ sucesso: false, mensagem: 'Informe sua senha atual para alterá-la.' });
            }
            if (senhaAtual) {
                const senhaValida = await bcrypt.compare(String(senhaAtual), monitor.senha);
                if (!senhaValida) {
                    return res.status(401).json({ sucesso: false, mensagem: 'Senha atual incorreta.' });
                }
            }
            if (String(senhaAlvo).length < 6) {
                return res.status(400).json({ sucesso: false, mensagem: 'A nova senha deve ter no mínimo 6 caracteres.' });
            }
            dadosAtualizados.senha = await bcrypt.hash(String(senhaAlvo), 10);
        }

        // Impede terminantemente alteração de tipo/perfil, status ou e-mail livremente
        dadosAtualizados.tipo = 'monitor';
        dadosAtualizados.email = monitor.email;
        dadosAtualizados.status_solicitacao = monitor.status_solicitacao;
        dadosAtualizados.ativo = monitor.ativo;

        await db.updateWhere('usuarios', u => Number(u.id) === monitorId, () => dadosAtualizados);

        const mapDisciplinas = new Map(disciplinasDb.map(d => [Number(d.id), d.nome]));
        const discsIds = Array.isArray(dadosAtualizados.disciplinas_atuacao)
            ? dadosAtualizados.disciplinas_atuacao.map(Number).filter(n => !isNaN(n))
            : [];
        const discsDetalhes = discsIds.map(id => ({ id, nome: mapDisciplinas.get(id) || `Disciplina #${id}` }));

        const dadosRetorno = {
            id: dadosAtualizados.id,
            nome: dadosAtualizados.nome,
            email: dadosAtualizados.email,
            apresentacao: dadosAtualizados.apresentacao || '',
            apresentacao_pessoal: dadosAtualizados.apresentacao_pessoal || '',
            experiencia: dadosAtualizados.experiencia || '',
            disponibilidade: dadosAtualizados.disponibilidade || '',
            disciplinas_atuacao: discsDetalhes,
            disciplinas_ids: discsIds,
            disciplinas_detalhes: discsDetalhes,
            tipo: 'monitor'
        };

        res.json({
            sucesso: true,
            mensagem: 'Perfil atualizado com sucesso!',
            dados: dadosRetorno,
            usuario: dadosRetorno
        });

    } catch (erro) {
        console.error('[monitor] Erro ao atualizar perfil:', erro);
        res.status(500).json({ sucesso: false, mensagem: 'Erro interno ao atualizar perfil.' });
    }
}

/**
 * 9. DETALHES DE ESTUDANTE ACOMPANHADO
 * GET /api/monitor/estudantes/:id
 * Estrita verificação de isolamento: somente estudantes vinculados ao monitor.
 */
async function detalhesEstudanteAcompanhado(req, res) {
    try {
        const monitorId = req.usuarioAutenticado.id;
        const estudanteId = Number(req.params.id);

        if (!estudanteId || isNaN(estudanteId)) {
            return res.status(400).json({ sucesso: false, mensagem: 'ID de estudante inválido.' });
        }

        const [vinculos, usuarios, duvidas, atendimentos, redacoes, diagnosticos, disciplinas, respostas] = await Promise.all([
            db.getTable('monitoria_estudantes'),
            db.getTable('usuarios'),
            db.getTable('duvidas'),
            db.getTable('atendimentos'),
            db.getTable('redacoes'),
            db.getTable('diagnosticos'),
            db.getTable('disciplinas'),
            db.getTable('respostas')
        ]);

        const vinculo = vinculos.find(v => Number(v.monitor_id) === monitorId && Number(v.estudante_id) === estudanteId && v.status !== 'inativo');
        if (!vinculo) {
            return res.status(403).json({
                sucesso: false,
                mensagem: 'Acesso negado. Este estudante não está vinculado ao seu acompanhamento pedagógico.'
            });
        }

        const estudante = usuarios.find(u => Number(u.id) === estudanteId);
        if (!estudante) {
            return res.status(404).json({ sucesso: false, mensagem: 'Estudante não encontrado no sistema.' });
        }

        const mapDisciplinas = new Map(disciplinas.map(d => [Number(d.id), d.nome]));

        const duvidasEstudante = duvidas
            .filter(d => Number(d.usuario_id) === estudanteId)
            .sort((a, b) => new Date(b.data_criacao || 0) - new Date(a.data_criacao || 0))
            .map(d => ({
                id: d.id,
                titulo: d.titulo,
                descricao: d.descricao,
                disciplina_id: d.disciplina_id,
                disciplina_nome: mapDisciplinas.get(Number(d.disciplina_id)) || 'Geral',
                status: (d.resposta && String(d.resposta).trim().length > 0) ? 'respondida' : 'pendente',
                resposta: d.resposta || null,
                data_criacao: d.data_criacao,
                data_resposta: d.data_resposta || null
            }));

        const atendimentosEstudante = (atendimentos || [])
            .filter(a => Number(a.estudante_id) === estudanteId && Number(a.monitor_id) === monitorId)
            .sort((a, b) => new Date(b.data_agendada || b.data || 0) - new Date(a.data_agendada || a.data || 0));

        const redacoesEstudante = (redacoes || [])
            .filter(r => Number(r.usuario_id) === estudanteId)
            .sort((a, b) => new Date(b.data_envio || 0) - new Date(a.data_envio || 0))
            .map(r => ({
                id: r.id,
                tema: r.tema,
                nota: r.nota,
                status: (r.nota !== null && r.nota !== undefined) ? 'corrigida' : 'pendente',
                data_envio: r.data_envio,
                data_correcao: r.data_correcao
            }));

        const diagEstudante = (diagnosticos || []).filter(d => Number(d.usuario_id) === estudanteId);
        const respostasEst = (respostas || []).filter(r => Number(r.usuario_id) === estudanteId);
        const acertosEst = respostasEst.filter(r => r.acertou === true || r.acertou === 1 || r.acertou === 'true').length;
        const redacoesCorrigidasEst = redacoesEstudante.filter(r => r.nota !== null && r.nota !== undefined);
        const mediaRedacoesEst = redacoesCorrigidasEst.length > 0
            ? Math.round(redacoesCorrigidasEst.reduce((acc, r) => acc + Number(r.nota), 0) / redacoesCorrigidasEst.length)
            : null;

        res.json({
            sucesso: true,
            dados: {
                estudante: {
                    id: estudante.id,
                    nome: estudante.nome,
                    email: estudante.email,
                    curso_interesse: estudante.curso_interesse || estudante.objetivo || 'Não informado',
                    data_cadastro: estudante.data_cadastro || null
                },
                vinculo: {
                    id: vinculo.id,
                    status: vinculo.status || 'ativo',
                    data_inicio: vinculo.data_inicio || vinculo.data_criacao,
                    observacoes: vinculo.observacoes || '',
                    disciplina_id: vinculo.disciplina_id,
                    disciplina_nome: vinculo.disciplina_id ? (mapDisciplinas.get(Number(vinculo.disciplina_id)) || 'Geral') : 'Geral'
                },
                evolucao_academica: {
                    questoes_respondidas: respostasEst.length,
                    acertos: acertosEst,
                    percentual_acertos: respostasEst.length > 0 ? Math.round((acertosEst / respostasEst.length) * 100) : null,
                    redacoes_enviadas: redacoesEstudante.length,
                    redacoes_corrigidas: redacoesCorrigidasEst.length,
                    media_redacoes: mediaRedacoesEst,
                    atendimentos_realizados: atendimentosEstudante.filter(a => a.status === 'realizado').length,
                    total_diagnosticos: diagEstudante.length
                },
                duvidas: duvidasEstudante,
                atendimentos: atendimentosEstudante,
                redacoes: redacoesEstudante,
                diagnosticos: diagEstudante
            }
        });
    } catch (erro) {
        console.error('[monitor] Erro ao obter detalhes do estudante acompanhado:', erro);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao buscar detalhes do estudante.' });
    }
}

/**
 * 10. LISTAGEM DE REDAÇÕES
 * GET /api/monitor/redacoes
 */
async function listarRedacoes(req, res) {
    try {
        const monitorId = req.usuarioAutenticado.id;
        const { status, page = 1, limit = 20 } = req.query;
        const [redacoes, usuarios] = await Promise.all([
            db.getTable('redacoes'),
            db.getTable('usuarios')
        ]);
        const mapUsuarios = new Map(usuarios.map(u => [Number(u.id), u]));

        // Redações sem monitor exclusivo ou atribuídas ao monitor logado
        const redacoesVisiveis = redacoes.filter(r => !r.monitor_id || Number(r.monitor_id) === monitorId);
        let resultado = [...redacoesVisiveis];
        if (status === 'pendente') {
            resultado = resultado.filter(r => r.nota === null || r.nota === undefined);
        } else if (status === 'corrigida') {
            resultado = resultado.filter(r => r.nota !== null && r.nota !== undefined);
        }

        resultado.sort((a, b) => new Date(b.data_envio || 0) - new Date(a.data_envio || 0));

        const total = resultado.length;
        const pageNum = Math.max(1, Number(page));
        const limitNum = Math.min(100, Math.max(1, Number(limit)));
        const offset = (pageNum - 1) * limitNum;
        const paginado = resultado.slice(offset, offset + limitNum);

        const enriquecido = paginado.map(r => {
            const est = mapUsuarios.get(Number(r.usuario_id)) || {};
            const foiCorrigida = r.nota !== null && r.nota !== undefined;
            return {
                id: r.id,
                usuario_id: r.usuario_id,
                estudante_nome: est.nome || 'Estudante',
                tema: r.tema,
                texto_preview: (r.texto || '').substring(0, 160) + ((r.texto || '').length > 160 ? '...' : ''),
                nota: r.nota !== undefined ? r.nota : null,
                feedback: r.feedback || null,
                status: foiCorrigida ? 'corrigida' : 'pendente',
                corrigida_por_professor: r.corrigida_por_professor || null,
                corrigido_por_nome: r.corrigido_por_nome || null,
                data_envio: r.data_envio,
                data_correcao: r.data_correcao || null
            };
        });

        res.json({
            sucesso: true,
            total,
            page: pageNum,
            limit: limitNum,
            total_paginas: Math.ceil(total / limitNum) || 1,
            dados: enriquecido,
            redacoes: enriquecido,
            stats: {
                total: redacoesVisiveis.length,
                pendentes: redacoesVisiveis.filter(r => r.nota === null || r.nota === undefined).length,
                corrigidas: redacoesVisiveis.filter(r => r.nota !== null && r.nota !== undefined).length
            }
        });
    } catch (erro) {
        console.error('[monitor] Erro ao listar redações:', erro);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao listar redações.' });
    }
}

/**
 * 11. DETALHES DE UMA REDAÇÃO
 * GET /api/monitor/redacoes/:id
 */
async function verRedacao(req, res) {
    try {
        const monitorId = req.usuarioAutenticado.id;
        const idRedacao = Number(req.params.id);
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

        if (redacao.monitor_id && Number(redacao.monitor_id) !== monitorId) {
            return res.status(403).json({ sucesso: false, mensagem: 'Esta redação está atribuída a outro monitor.' });
        }

        const estudante = usuarios.find(u => Number(u.id) === Number(redacao.usuario_id));
        let correcaoDetalhada = null;
        if (redacao.correcao_completa) {
            try {
                correcaoDetalhada = typeof redacao.correcao_completa === 'string'
                    ? JSON.parse(redacao.correcao_completa)
                    : redacao.correcao_completa;
            } catch (_) { }
        }

        const payload = {
            id: redacao.id,
            usuario_id: redacao.usuario_id,
            estudante_nome: estudante ? estudante.nome : 'Estudante',
            tema: redacao.tema,
            texto: redacao.texto,
            nota: redacao.nota !== undefined ? redacao.nota : null,
            feedback: redacao.feedback || null,
            correcao_detalhada: correcaoDetalhada,
            status: (redacao.nota !== null && redacao.nota !== undefined) ? 'corrigida' : 'pendente',
            corrigida_por_professor: redacao.corrigida_por_professor || null,
            corrigido_por_nome: redacao.corrigido_por_nome || null,
            data_envio: redacao.data_envio,
            data_correcao: redacao.data_correcao || null
        };

        res.json({
            sucesso: true,
            dados: payload,
            redacao: payload
        });
    } catch (erro) {
        console.error('[monitor] Erro ao ver redação:', erro);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao buscar detalhes da redação.' });
    }
}

/**
 * 12. CORRIGIR REDAÇÃO (CRITÉRIOS ENEM C1-C5)
 * POST /api/monitor/redacoes/:id/correcao
 */
async function corrigirRedacao(req, res) {
    try {
        const idRedacao = Number(req.params.id);
        const {
            nota,
            feedback,
            competencia1,
            competencia2,
            competencia3,
            competencia4,
            competencia5,
            comentarios_competencias
        } = req.body || {};
        const monitor = req.usuarioAutenticado;

        if (!idRedacao || isNaN(idRedacao)) {
            return res.status(400).json({ sucesso: false, mensagem: 'ID de redação inválido.' });
        }

        const c1 = Number(competencia1 !== undefined ? competencia1 : 0);
        const c2 = Number(competencia2 !== undefined ? competencia2 : 0);
        const c3 = Number(competencia3 !== undefined ? competencia3 : 0);
        const c4 = Number(competencia4 !== undefined ? competencia4 : 0);
        const c5 = Number(competencia5 !== undefined ? competencia5 : 0);

        const comps = [c1, c2, c3, c4, c5];
        for (let i = 0; i < comps.length; i++) {
            if (isNaN(comps[i]) || comps[i] < 0 || comps[i] > 200) {
                return res.status(400).json({
                    sucesso: false,
                    mensagem: `Competência ${i + 1} inválida. Cada competência deve ser de 0 a 200.`
                });
            }
        }

        const notaTotalCalculada = c1 + c2 + c3 + c4 + c5;
        const notaFinal = (nota !== undefined && nota !== null && !isNaN(Number(nota))) ? Number(nota) : notaTotalCalculada;

        if (notaFinal < 0 || notaFinal > 1000) {
            return res.status(400).json({ sucesso: false, mensagem: 'A nota total da redação deve estar entre 0 e 1000.' });
        }

        if (!feedback || String(feedback).trim().length < 20) {
            return res.status(400).json({
                sucesso: false,
                mensagem: 'O parecer/feedback pedagógico deve conter no mínimo 20 caracteres.'
            });
        }

        const redacoes = await db.getTable('redacoes');
        const redacao = redacoes.find(r => Number(r.id) === idRedacao);
        if (!redacao) {
            return res.status(404).json({ sucesso: false, mensagem: 'Redação não encontrada.' });
        }

        if (redacao.monitor_id && Number(redacao.monitor_id) !== monitor.id) {
            return res.status(403).json({ sucesso: false, mensagem: 'Esta redação está atribuída a outro monitor.' });
        }

        const agora = new Date().toISOString();
        const feedbackLimpo = String(feedback).trim();
        const cc = comentarios_competencias && typeof comentarios_competencias === 'object' ? comentarios_competencias : {};

        const correcaoDetalhada = {
            tipo: 'monitor',
            avaliador_id: monitor.id,
            avaliador_nome: monitor.nome,
            nota_total: notaFinal,
            nota_c1: c1,
            nota_c2: c2,
            nota_c3: c3,
            nota_c4: c4,
            nota_c5: c5,
            feedback: feedbackLimpo,
            resumo_geral: feedbackLimpo,
            competencias: {
                c1, c2, c3, c4, c5
            },
            analise_competencias: {
                c1: { diagnostico: cc.c1 ? String(cc.c1).trim() : `Nota atribuída pelo monitor na Competência 1: ${c1}/200.` },
                c2: { diagnostico: cc.c2 ? String(cc.c2).trim() : `Nota atribuída pelo monitor na Competência 2: ${c2}/200.` },
                c3: { diagnostico: cc.c3 ? String(cc.c3).trim() : `Nota atribuída pelo monitor na Competência 3: ${c3}/200.` },
                c4: { diagnostico: cc.c4 ? String(cc.c4).trim() : `Nota atribuída pelo monitor na Competência 4: ${c4}/200.` },
                c5: { diagnostico: cc.c5 ? String(cc.c5).trim() : `Nota atribuída pelo monitor na Competência 5: ${c5}/200.` }
            },
            data_correcao: agora
        };

        const dadosAtualizados = {
            ...redacao,
            monitor_id: redacao.monitor_id || monitor.id,
            nota: notaFinal,
            feedback: feedbackLimpo,
            correcao_completa: JSON.stringify(correcaoDetalhada),
            corrigida_por_professor: monitor.id,
            corrigido_por_nome: monitor.nome,
            data_correcao: agora
        };

        await db.updateWhere('redacoes', r => Number(r.id) === idRedacao, () => dadosAtualizados);

        // Notificar o estudante
        try {
            await db.insert('notificacoes', {
                usuario_id: redacao.usuario_id,
                titulo: 'Sua redação foi corrigida!',
                mensagem: `O monitor ${monitor.nome} concluiu a correção da sua redação sobre "${redacao.tema}". Nota: ${notaFinal}/1000.`,
                tipo: 'redacao',
                lida: false,
                link: '/redacao.html',
                data_criacao: agora
            });
        } catch (_) { }

        res.json({
            sucesso: true,
            mensagem: 'Redação corrigida com sucesso!',
            redacao_id: idRedacao,
            nota: notaFinal,
            dados: dadosAtualizados
        });
    } catch (erro) {
        console.error('[monitor] Erro ao corrigir redação:', erro);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao registrar correção de redação.' });
    }
}

/**
 * 13. CONSULTAR AGENDA E DISPONIBILIDADE
 * GET /api/monitor/agenda
 */
async function obterAgenda(req, res) {
    try {
        const monitorId = req.usuarioAutenticado.id;
        const [agenda, usuarios] = await Promise.all([
            db.getTable('agenda_monitor'),
            db.getTable('usuarios')
        ]);
        const minhaAgenda = agenda.find(a => Number(a.monitor_id) === monitorId);
        const monitor = usuarios.find(u => Number(u.id) === monitorId);

        const agendaVazia = {
            monitor_id: monitorId,
            dias_semana: [],
            horarios: [],
            modalidade: '',
            observacoes: monitor?.disponibilidade || ''
        };

        res.json({
            sucesso: true,
            dados: minhaAgenda || agendaVazia,
            agenda: minhaAgenda || agendaVazia
        });
    } catch (erro) {
        console.error('[monitor] Erro ao obter agenda:', erro);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao consultar agenda.' });
    }
}

/**
 * 14. SALVAR AGENDA E DISPONIBILIDADE
 * POST /api/monitor/agenda
 */
async function salvarAgenda(req, res) {
    try {
        const monitorId = req.usuarioAutenticado.id;
        const { dias_semana, horarios, modalidade, observacoes } = req.body || {};

        const agenda = await db.getTable('agenda_monitor');
        const index = agenda.findIndex(a => Number(a.monitor_id) === monitorId);
        const agora = new Date().toISOString();

        const diasArray = Array.isArray(dias_semana)
            ? dias_semana
            : (dias_semana ? String(dias_semana).split(',').map(s => s.trim()).filter(Boolean) : []);

        const horariosArray = Array.isArray(horarios)
            ? horarios
            : (horarios ? String(horarios).split(',').map(s => s.trim()).filter(Boolean) : []);

        const registro = {
            id: index !== -1 ? agenda[index].id : undefined,
            monitor_id: monitorId,
            dias_semana: diasArray,
            horarios: horariosArray,
            modalidade: modalidade || 'Online',
            observacoes: observacoes || '',
            data_atualizacao: agora
        };

        if (index !== -1) {
            await db.updateWhere('agenda_monitor', a => Number(a.monitor_id) === monitorId, () => registro);
        } else {
            await db.insert('agenda_monitor', registro);
        }

        res.json({
            sucesso: true,
            mensagem: 'Agenda e disponibilidade atualizadas com sucesso!',
            dados: registro
        });
    } catch (erro) {
        console.error('[monitor] Erro ao salvar agenda:', erro);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao salvar agenda.' });
    }
}

/**
 * 15. LISTAR ATENDIMENTOS DO MONITOR
 * GET /api/monitor/atendimentos
 */
async function listarAtendimentos(req, res) {
    try {
        const monitorId = req.usuarioAutenticado.id;
        const [atendimentos, usuarios, disciplinas] = await Promise.all([
            db.getTable('atendimentos'),
            db.getTable('usuarios'),
            db.getTable('disciplinas')
        ]);

        const mapUsuarios = new Map(usuarios.map(u => [Number(u.id), u]));
        const mapDisciplinas = new Map(disciplinas.map(d => [Number(d.id), d.nome]));

        const meusAtendimentos = (atendimentos || [])
            .filter(a => Number(a.monitor_id) === monitorId)
            .sort((a, b) => new Date(b.data_agendada || b.data || 0) - new Date(a.data_agendada || a.data || 0));

        const enriquecidos = meusAtendimentos.map(a => {
            const est = mapUsuarios.get(Number(a.estudante_id)) || {};
            return {
                id: a.id,
                estudante_id: a.estudante_id,
                estudante_nome: est.nome || a.estudante_nome || 'Estudante',
                estudante_email: est.email || '',
                disciplina_id: a.disciplina_id || null,
                disciplina_nome: a.disciplina_id ? (mapDisciplinas.get(Number(a.disciplina_id)) || 'Geral') : 'Geral',
                data_agendada: a.data_agendada || a.data,
                horario: a.horario || '14:00',
                modalidade: a.modalidade || 'Online',
                status: a.status || 'agendado',
                observacoes: a.observacoes || '',
                link_reuniao: a.link_reuniao || '',
                data_criacao: a.data_criacao
            };
        });

        res.json({
            sucesso: true,
            total: enriquecidos.length,
            dados: enriquecidos,
            atendimentos: enriquecidos
        });
    } catch (erro) {
        console.error('[monitor] Erro ao listar atendimentos:', erro);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao listar atendimentos.' });
    }
}

/**
 * 16. CRIAR ATENDIMENTO AGENDADO
 * POST /api/monitor/atendimentos
 */
async function criarAtendimento(req, res) {
    try {
        const monitorId = req.usuarioAutenticado.id;
        const { estudante_id, disciplina_id, data_agendada, horario, modalidade, observacoes, link_reuniao } = req.body || {};

        if (!estudante_id || !data_agendada) {
            return res.status(400).json({ sucesso: false, mensagem: 'Estudante e data são obrigatórios para agendar atendimento.' });
        }

        // Valida vínculo obrigatório ativo com o estudante
        const vinculos = await db.getTable('monitoria_estudantes');
        const vinculado = vinculos.some(v => Number(v.monitor_id) === monitorId && Number(v.estudante_id) === Number(estudante_id) && v.status !== 'inativo');
        if (!vinculado) {
            return res.status(403).json({
                sucesso: false,
                mensagem: 'Não é possível agendar atendimento para estudantes não vinculados ao seu acompanhamento.'
            });
        }

        const usuarios = await db.getTable('usuarios');
        const estudante = usuarios.find(u => Number(u.id) === Number(estudante_id));

        const agora = new Date().toISOString();
        const inserido = await db.insert('atendimentos', {
            monitor_id: monitorId,
            estudante_id: Number(estudante_id),
            estudante_nome: estudante ? estudante.nome : 'Estudante',
            disciplina_id: disciplina_id ? Number(disciplina_id) : null,
            data_agendada,
            horario: horario || '14:00',
            modalidade: modalidade || 'Online',
            status: 'agendado',
            observacoes: observacoes || '',
            link_reuniao: link_reuniao || '',
            data_criacao: agora
        });
        const novoAtendimento = inserido.record || { id: inserido.insertId, monitor_id: monitorId, estudante_id: Number(estudante_id), status: 'agendado', data_agendada, horario: horario || '14:00' };

        try {
            await db.insert('notificacoes', {
                usuario_id: Number(estudante_id),
                titulo: 'Novo atendimento pedagógico agendado',
                mensagem: `O monitor ${req.usuarioAutenticado.nome} agendou um atendimento para ${data_agendada} às ${horario || '14:00'}.`,
                tipo: 'atendimento',
                lida: false,
                link: '/dashboard.html',
                data_criacao: agora
            });
        } catch (_) { }

        res.json({
            sucesso: true,
            mensagem: 'Atendimento agendado com sucesso!',
            dados: novoAtendimento,
            atendimento: novoAtendimento
        });
    } catch (erro) {
        console.error('[monitor] Erro ao criar atendimento:', erro);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao agendar atendimento.' });
    }
}

/**
 * 17. ATUALIZAR STATUS DE ATENDIMENTO
 * PATCH /api/monitor/atendimentos/:id/status
 */
async function atualizarStatusAtendimento(req, res) {
    try {
        const monitorId = req.usuarioAutenticado.id;
        const idAtendimento = Number(req.params.id);
        const { status, observacoes } = req.body || {};

        if (!['solicitado', 'agendado', 'realizado', 'cancelado'].includes(status)) {
            return res.status(400).json({ sucesso: false, mensagem: 'Status inválido. Use solicitado, agendado, realizado ou cancelado.' });
        }

        const atendimentos = await db.getTable('atendimentos');
        const atendimento = atendimentos.find(a => Number(a.id) === idAtendimento && Number(a.monitor_id) === monitorId);
        if (!atendimento) {
            return res.status(404).json({ sucesso: false, mensagem: 'Atendimento não encontrado ou não pertence a este monitor.' });
        }

        const agora = new Date().toISOString();
        const atualizado = {
            ...atendimento,
            status,
            observacoes: observacoes !== undefined ? observacoes : atendimento.observacoes,
            data_atualizacao: agora
        };

        await db.updateWhere('atendimentos', a => Number(a.id) === idAtendimento, () => atualizado);

        // Notificar estudante sobre alteração no atendimento
        try {
            await db.insert('notificacoes', {
                usuario_id: Number(atendimento.estudante_id),
                titulo: 'Atualização no atendimento pedagógico',
                mensagem: `Seu atendimento do dia ${atendimento.data_agendada || atendimento.data} foi atualizado para "${status}" por ${req.usuarioAutenticado.nome}.`,
                tipo: 'atendimento',
                lida: false,
                link: '/dashboard.html',
                data_criacao: agora
            });
        } catch (_) { }

        res.json({
            sucesso: true,
            mensagem: `Atendimento marcado como ${status}.`,
            dados: atualizado
        });
    } catch (erro) {
        console.error('[monitor] Erro ao atualizar status do atendimento:', erro);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao atualizar atendimento.' });
    }
}

/**
 * 18. LISTAGEM DE NOTIFICAÇÕES PEDAGÓGICAS
 * GET /api/monitor/notificacoes
 */
async function listarNotificacoes(req, res) {
    try {
        const monitorId = req.usuarioAutenticado.id;
        const todasNotifs = await db.getTable('notificacoes');

        const minhas = (todasNotifs || [])
            .filter(n => Number(n.usuario_id) === monitorId)
            .sort((a, b) => new Date(b.data_criacao || 0) - new Date(a.data_criacao || 0));

        res.json({
            sucesso: true,
            total: minhas.length,
            nao_lidas: minhas.filter(n => !n.lida).length,
            dados: minhas,
            notificacoes: minhas
        });
    } catch (erro) {
        console.error('[monitor] Erro ao listar notificações:', erro);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao listar notificações.' });
    }
}

/**
 * 19. MARCAR NOTIFICAÇÃO COMO LIDA
 * PATCH /api/monitor/notificacoes/:id/lida
 */
async function marcarNotificacaoLida(req, res) {
    try {
        const monitorId = req.usuarioAutenticado.id;
        const idNotif = Number(req.params.id);

        await db.updateWhere(
            'notificacoes',
            n => Number(n.id) === idNotif && Number(n.usuario_id) === monitorId,
            n => ({ ...n, lida: true })
        );

        res.json({ sucesso: true, mensagem: 'Notificação marcada como lida.' });
    } catch (erro) {
        console.error('[monitor] Erro ao marcar notificação:', erro);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao atualizar notificação.' });
    }
}

/**
 * 20. LIMPAR TODAS AS NOTIFICAÇÕES (MARCAR COMO LIDAS)
 * POST /api/monitor/notificacoes/limpar
 */
async function limparNotificacoes(req, res) {
    try {
        const monitorId = req.usuarioAutenticado.id;
        await db.updateWhere(
            'notificacoes',
            n => Number(n.usuario_id) === monitorId,
            n => ({ ...n, lida: true })
        );
        res.json({ sucesso: true, mensagem: 'Todas as notificações foram marcadas como lidas.' });
    } catch (erro) {
        console.error('[monitor] Erro ao limpar notificações:', erro);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao limpar notificações.' });
    }
}

module.exports = {
    visaoGeral,
    listarDuvidas,
    verDuvida,
    responderDuvida,
    listarEstudantesAcompanhados,
    detalhesEstudanteAcompanhado,
    listarRedacoes,
    verRedacao,
    corrigirRedacao,
    obterAgenda,
    salvarAgenda,
    listarAtendimentos,
    criarAtendimento,
    atualizarStatusAtendimento,
    listarNotificacoes,
    marcarNotificacaoLida,
    limparNotificacoes,
    listarMateriaisApoio,
    obterPerfil,
    atualizarPerfil
};
