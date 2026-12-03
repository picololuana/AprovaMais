/**
 * gamificacao.js — Serviço de Missões, XP e Conquistas do Aprova+
 *
 * Responsável por:
 *  - Fuso horário oficial: America/Sao_Paulo
 *  - Catálogo central e balanceado de missões
 *  - Atribuição diária de 3 missões por sorteio idempotente
 *  - Preservação e acúmulo de missões pendentes de dias anteriores
 *  - Progresso automático disparado por atividades legítimas
 *  - Cálculo determinístico de níveis e XP acumulado
 *  - Catálogo e desbloqueio de conquistas com critérios verificáveis
 *  - Prevenção rigorosa contra duplicação de recompensas
 */

'use strict';

const db = require('./jsonDatabase');

// ============================================================
// 1. DATA E FUSO HORÁRIO OFICIAL (America/Sao_Paulo)
// ============================================================

/**
 * Retorna a data civil local de Brasília no formato 'YYYY-MM-DD'.
 * Garante que a virada de dia ocorra exatamente à meia-noite local,
 * e não às 21:00 UTC.
 */
function dataHojeSP() {
    try {
        const formatter = new Intl.DateTimeFormat('pt-BR', {
            timeZone: 'America/Sao_Paulo',
            year: 'numeric',
            month: '2-digit',
            day: '2-digit'
        });
        const parts = formatter.formatToParts(new Date());
        const dia = parts.find(p => p.type === 'day').value;
        const mes = parts.find(p => p.type === 'month').value;
        const ano = parts.find(p => p.type === 'year').value;
        return `${ano}-${mes}-${dia}`;
    } catch (_) {
        // Fallback defensivo com offset fixo de -3 horas
        const agora = new Date();
        const brasilia = new Date(agora.getTime() - (3 * 60 * 60 * 1000));
        return brasilia.toISOString().slice(0, 10);
    }
}

// ============================================================
// 2. TABELA DE NÍVEIS
// ============================================================

const NIVEIS = [
    { nivel: 1,  nome: 'Iniciante',    xp_minimo: 0 },
    { nivel: 2,  nome: 'Estudioso',    xp_minimo: 200 },
    { nivel: 3,  nome: 'Dedicado',     xp_minimo: 500 },
    { nivel: 4,  nome: 'Aplicado',     xp_minimo: 1000 },
    { nivel: 5,  nome: 'Avançado',     xp_minimo: 2000 },
    { nivel: 6,  nome: 'Especialista', xp_minimo: 3500 },
    { nivel: 7,  nome: 'Mestre',       xp_minimo: 5500 },
    { nivel: 8,  nome: 'Elite',        xp_minimo: 8000 },
    { nivel: 9,  nome: 'Lendário',     xp_minimo: 12000 },
    { nivel: 10, nome: 'Aprovado+',    xp_minimo: 18000 },
];

// ============================================================
// 3. TABELA DE RECOMPENSAS POR ATIVIDADE
// ============================================================

const RECOMPENSAS = {
    questao_respondida: { xp: 10, limite_diario_xp: 150 }, // máx 15 questões pontuadas/dia
    questao_acertada:   { xp: 5,  limite_diario_xp: 75  }, // bônus de acerto
    redacao_enviada:    { xp: 50, limite_diario_xp: 100 }, // até 2 redações/dia
    missao_concluida:   { xp: 0,  limite_diario_xp: 9999 }, // XP definido na própria missão
    pomodoro_concluido: { xp: 15, limite_diario_xp: 90  }, // máx 6 sessões/dia
    flashcard_revisado: { xp: 5,  limite_diario_xp: 50  }, // máx 10 revisões/dia
    quiz_acerto:        { xp: 8,  limite_diario_xp: 80  }, // máx 10 acertos/dia
};

// ============================================================
// 4. CATÁLOGO CENTRAL DE MISSÕES DIÁRIAS
// ============================================================

const CATALOGO_MISSOES = [
    {
        id: 1,
        codigo: 'resp_3_questoes',
        titulo: 'Primeiros Passos',
        descricao: 'Responda 3 questões de estudo ou simulado.',
        icone: '📚',
        tipo_atividade: 'questoes_respondidas',
        meta: 3,
        xp_recompensa: 25
    },
    {
        id: 2,
        codigo: 'resp_8_questoes',
        titulo: 'Persistência no Treino',
        descricao: 'Responda 8 questões de qualquer disciplina.',
        icone: '🎯',
        tipo_atividade: 'questoes_respondidas',
        meta: 8,
        xp_recompensa: 50
    },
    {
        id: 3,
        codigo: 'acertar_3_questoes',
        titulo: 'Precisão de Prova',
        descricao: 'Acerte 3 questões em seus treinos.',
        icone: '✅',
        tipo_atividade: 'questoes_acertadas',
        meta: 3,
        xp_recompensa: 30
    },
    {
        id: 4,
        codigo: 'acertar_6_questoes',
        titulo: 'Foco no Acerto',
        descricao: 'Acerte 6 questões no módulo Estudar ou Quiz.',
        icone: '⭐',
        tipo_atividade: 'questoes_acertadas',
        meta: 6,
        xp_recompensa: 55
    },
    {
        id: 5,
        codigo: 'foco_pomodoro_1',
        titulo: 'Momento de Foco',
        descricao: 'Conclua 1 sessão completa no Pomodoro.',
        icone: '⏱️',
        tipo_atividade: 'pomodoros_concluidos',
        meta: 1,
        xp_recompensa: 25
    },
    {
        id: 6,
        codigo: 'foco_pomodoro_2',
        titulo: 'Concentração Redobrada',
        descricao: 'Conclua 2 sessões de estudo no Pomodoro.',
        icone: '🔥',
        tipo_atividade: 'pomodoros_concluidos',
        meta: 2,
        xp_recompensa: 45
    },
    {
        id: 7,
        codigo: 'revisar_3_flashcards',
        titulo: 'Memória Ativa',
        descricao: 'Revise 3 flashcards cadastrados.',
        icone: '🗂️',
        tipo_atividade: 'flashcards_revisados',
        meta: 3,
        xp_recompensa: 20
    },
    {
        id: 8,
        codigo: 'revisar_6_flashcards',
        titulo: 'Revisão Consolidada',
        descricao: 'Revise 6 flashcards para fixar conteúdos.',
        icone: '🧠',
        tipo_atividade: 'flashcards_revisados',
        meta: 6,
        xp_recompensa: 40
    },
    {
        id: 9,
        codigo: 'quiz_3_acertos',
        titulo: 'Desafio Rápido',
        descricao: 'Acerte 3 questões no Quiz de perguntas rápidas.',
        icone: '⚡',
        tipo_atividade: 'quiz_acertos',
        meta: 3,
        xp_recompensa: 30
    },
    {
        id: 10,
        codigo: 'quiz_5_acertos',
        titulo: 'Mestre do Quiz',
        descricao: 'Acerte 5 questões jogando o Quiz educativo.',
        icone: '🏆',
        tipo_atividade: 'quiz_acertos',
        meta: 5,
        xp_recompensa: 50
    },
    {
        id: 11,
        codigo: 'enviar_redacao_1',
        titulo: 'Escrita Nota 1000',
        descricao: 'Envie 1 redação para correção pedagógica com IA.',
        icone: '✏️',
        tipo_atividade: 'redacoes_enviadas',
        meta: 1,
        xp_recompensa: 60
    }
];

// ============================================================
// 5. CATÁLOGO CENTRAL DE CONQUISTAS
// ============================================================

const CATALOGO_CONQUISTAS = [
    { id: 1,  codigo: 'primeira_questao',   titulo: 'Primeira Questão',     descricao: 'Respondeu sua primeira questão no Aprova+',   icone: '🏅', criterio: 'total_questoes',      criterio_valor: 1 },
    { id: 2,  codigo: 'dez_questoes',       titulo: 'Praticante Dedicado',   descricao: 'Respondeu 10 questões no total',             icone: '🏃', criterio: 'total_questoes',      criterio_valor: 10 },
    { id: 3,  codigo: 'cinquenta_questoes', titulo: 'Maratonista do ENEM',  descricao: 'Respondeu 50 questões no total',             icone: '🎯', criterio: 'total_questoes',      criterio_valor: 50 },
    { id: 4,  codigo: 'primeiro_acerto',    titulo: 'Ponto Certeiro',       descricao: 'Acertou sua primeira questão',               icone: '✅', criterio: 'total_acertos',       criterio_valor: 1 },
    { id: 5,  codigo: 'vinte_acertos',      titulo: 'Gabaritando Conteúdos',descricao: 'Acertou 20 questões em seus estudos',         icone: '🌟', criterio: 'total_acertos',       criterio_valor: 20 },
    { id: 6,  codigo: 'primeira_missao',    titulo: 'Missão Cumprida',      descricao: 'Concluiu sua primeira missão de estudo',     icone: '🎖️', criterio: 'missoes_concluidas',   criterio_valor: 1 },
    { id: 7,  codigo: 'cinco_missoes',      titulo: 'Estrategista',         descricao: 'Concluiu 5 missões atribuídas',              icone: '🚀', criterio: 'missoes_concluidas',   criterio_valor: 5 },
    { id: 8,  codigo: 'dez_missoes',        titulo: 'Veterano de Missões',  descricao: 'Concluiu 10 missões atribuídas',             icone: '👑', criterio: 'missoes_concluidas',   criterio_valor: 10 },
    { id: 9,  codigo: 'nivel_cinco',        titulo: 'Nível Avançado',       descricao: 'Atingiu o Nível 5 no Aprova+',               icone: '⭐', criterio: 'nivel',               criterio_valor: 5 },
    { id: 10, codigo: 'nivel_dez',          titulo: 'Aprovado Máximo',      descricao: 'Atingiu o Nível 10 (Aprovado+)',             icone: '🏆', criterio: 'nivel',               criterio_valor: 10 },
    { id: 11, codigo: 'xp_500',             titulo: 'Reserva de XP',        descricao: 'Acumulou 500 XP em atividades',              icone: '✨', criterio: 'xp_total',            criterio_valor: 500 },
    { id: 12, codigo: 'xp_2000',            titulo: 'Colecionador de XP',   descricao: 'Acumulou 2000 XP em atividades',             icone: '💎', criterio: 'xp_total',            criterio_valor: 2000 },
    { id: 13, codigo: 'pomodoro_foco',      titulo: 'Mente Blindada',       descricao: 'Completou 3 sessões de foco no Pomodoro',    icone: '⏱️', criterio: 'total_pomodoros',     criterio_valor: 3 },
    { id: 14, codigo: 'memoria_afiacao',    titulo: 'Memória de Aço',       descricao: 'Revisou flashcards 5 vezes',                 icone: '🗂️', criterio: 'total_revisoes',      criterio_valor: 5 },
    { id: 15, codigo: 'redator_iniciante',  titulo: 'Redator Iniciante',    descricao: 'Enviou 1 redação para análise com IA',       icone: '✏️', criterio: 'total_redacoes',      criterio_valor: 1 },
    { id: 16, codigo: 'mestre_quiz',        titulo: 'Craque do Quiz',       descricao: 'Acertou 10 questões no Quiz educativo',      icone: '⚡', criterio: 'total_quiz_acertos',  criterio_valor: 10 },
];

// ============================================================
// 6. CÁLCULO DE NÍVEL E XP ACUMULADO
// ============================================================

/**
 * Calcula o nível (1 a 10) e percentual para o próximo com base no XP total.
 */
function calcularNivel(xpTotal) {
    const totalSeguro = Math.max(0, Number(xpTotal) || 0);
    let nivelAtual = NIVEIS[0];
    let proximo = null;

    for (let i = NIVEIS.length - 1; i >= 0; i--) {
        if (totalSeguro >= NIVEIS[i].xp_minimo) {
            nivelAtual = NIVEIS[i];
            proximo = NIVEIS[i + 1] || null;
            break;
        }
    }

    const xpNoNivel = totalSeguro - nivelAtual.xp_minimo;
    const xpParaProximo = proximo ? proximo.xp_minimo - nivelAtual.xp_minimo : null;
    const percentual = proximo
        ? Math.min(100, Math.max(0, Math.round((xpNoNivel / xpParaProximo) * 100)))
        : 100;

    return {
        nivel: nivelAtual.nivel,
        nome: nivelAtual.nome,
        xp_total: totalSeguro,
        xp_no_nivel: xpNoNivel,
        xp_para_proximo: xpParaProximo,
        percentual_nivel: percentual,
        proximo_nivel: proximo ? proximo.nome : null
    };
}

/**
 * Retorna os dados completos de nível e saldo de XP do usuário.
 */
async function buscarXpUsuario(usuarioId) {
    const id = Number(usuarioId);
    if (!id || isNaN(id)) return calcularNivel(0);

    const eventos = await db.getTable('xp_eventos');
    const meusEventos = eventos.filter(e => Number(e.usuario_id) === id);
    const xpTotal = meusEventos.reduce((soma, e) => soma + (Number(e.xp_concedido) || 0), 0);
    return calcularNivel(xpTotal);
}

/**
 * Concede XP de forma autoritativa e segura no backend com anti-duplicação.
 */
async function concederXp(usuarioId, tipo, referenciaId, xpSugerido) {
    const id = Number(usuarioId);
    if (!id || isNaN(id)) return { concedido: false, motivo: 'usuario_invalido', xp: 0 };

    const config = RECOMPENSAS[tipo];
    if (!config) {
        return { concedido: false, motivo: 'tipo_atividade_invalido', xp: 0 };
    }

    const hoje = dataHojeSP();
    const eventos = await db.getTable('xp_eventos');

    // Anti-duplicação: mesmo evento/referência para o mesmo usuário
    const refStr = String(referenciaId);
    const jaConcedido = eventos.some(e =>
        Number(e.usuario_id) === id &&
        e.tipo === tipo &&
        String(e.referencia_id) === refStr
    );

    if (jaConcedido) {
        return { concedido: false, motivo: 'duplicado', xp: 0 };
    }

    // Limite diário por tipo
    const meusEventosHoje = eventos.filter(e =>
        Number(e.usuario_id) === id &&
        e.tipo === tipo &&
        e.data === hoje
    );
    const totalHoje = meusEventosHoje.reduce((s, e) => s + (Number(e.xp_concedido) || 0), 0);

    if (totalHoje >= config.limite_diario_xp && config.limite_diario_xp > 0) {
        return { concedido: false, motivo: 'limite_diario_atingido', xp: 0 };
    }

    // Define o XP autoritativamente a partir do catálogo ou do valor da missão
    let valorXp = config.xp;
    if (tipo === 'missao_concluida' && xpSugerido > 0) {
        valorXp = Number(xpSugerido);
    }

    if (valorXp <= 0) {
        return { concedido: false, motivo: 'xp_zero', xp: 0 };
    }

    await db.insert('xp_eventos', {
        usuario_id: id,
        tipo,
        referencia_id: refStr,
        xp_concedido: valorXp,
        data: hoje
    });

    return { concedido: true, xp: valorXp };
}

// ============================================================
// 7. ATRIBUIÇÃO E GESTÃO DE MISSÕES DIÁRIAS
// ============================================================

/**
 * Embaralha um array (Fisher-Yates) sem mutar o original.
 */
function embaralharArray(arr) {
    const copia = [...arr];
    for (let i = copia.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [copia[i], copia[j]] = [copia[j], copia[i]];
    }
    return copia;
}

/**
 * Obtém ou atribui 3 missões diárias para o usuário na data atual,
 * preservando todas as missões pendentes de dias anteriores.
 * Operação 100% idempotente (não duplica em múltiplos recarregamentos).
 */
async function obterOuAtribuirMissoesUsuario(usuarioId) {
    const id = Number(usuarioId);
    if (!id || isNaN(id)) {
        return { missoes_do_dia: [], missoes_pendentes_anteriores: [], missoes_concluidas: [], todas: [] };
    }

    const hoje = dataHojeSP();
    const todasMissoesUsuario = await db.getTable('missoes_usuario');
    const minhas = todasMissoesUsuario.filter(m => Number(m.usuario_id) === id);

    // Separar missões já cadastradas
    const doDia = minhas.filter(m => m.data_atribuicao === hoje);
    const pendentesAnteriores = minhas.filter(m => m.data_atribuicao < hoje && !m.concluida);
    const concluidas = minhas.filter(m => m.concluida);

    // Se o usuário ainda não recebeu missões hoje, sortear 3 do catálogo
    if (doDia.length === 0) {
        // Códigos de missões que já estão pendentes ativas (evita sortear a mesma)
        const codigosAtivos = new Set(pendentesAnteriores.map(p => p.missao_codigo));

        // Filtra missões do catálogo elegíveis
        let elegiveis = CATALOGO_MISSOES.filter(c => !codigosAtivos.has(c.codigo));
        if (elegiveis.length < 3) {
            elegiveis = CATALOGO_MISSOES; // se o usuário tiver muitas pendências, permite reaproveitar do catálogo
        }

        const sorteadas = embaralharArray(elegiveis).slice(0, 3);
        const novosRegistros = sorteadas.map(missao => ({
            usuario_id: id,
            missao_codigo: missao.codigo,
            titulo: missao.titulo,
            descricao: missao.descricao,
            icone: missao.icone,
            tipo_atividade: missao.tipo_atividade,
            meta: missao.meta,
            xp_recompensa: missao.xp_recompensa,
            data_atribuicao: hoje,
            progresso_atual: 0,
            concluida: false,
            data_conclusao: null,
            xp_concedido: false
        }));

        if (novosRegistros.length > 0) {
            const inseridas = await db.insertMany('missoes_usuario', novosRegistros);
            doDia.push(...inseridas);
        }
    }

    return {
        missoes_do_dia: doDia,
        missoes_pendentes_anteriores: pendentesAnteriores,
        missoes_concluidas: concluidas,
        todas: [...pendentesAnteriores, ...doDia, ...concluidas]
    };
}

/**
 * Atualiza o progresso das missões ativas compatíveis com a atividade realizada.
 * Concede XP automaticamente se a meta for atingida e desbloqueia conquistas.
 */
async function registrarProgressoAtividade(usuarioId, tipoAtividade, incremento = 1, referenciaId = null) {
    const id = Number(usuarioId);
    if (!id || isNaN(id) || !tipoAtividade) return { missoes_concluidas: [], novas_conquistas: [] };

    const hoje = dataHojeSP();
    const todasMissoesUsuario = await db.getTable('missoes_usuario');
    const minhasAtivas = todasMissoesUsuario.filter(m =>
        Number(m.usuario_id) === id &&
        !m.concluida &&
        m.tipo_atividade === tipoAtividade
    );

    if (minhasAtivas.length === 0) {
        // Mesmo sem missões ativas para essa atividade, verifica conquistas gerais
        const novasConquistas = await verificarConquistas(id);
        return { missoes_concluidas: [], novas_conquistas: novasConquistas };
    }

    const missoesConcluidasAgora = [];

    // Atualiza cada missão ativa compatível
    for (const missao of minhasAtivas) {
        const novoProgresso = Math.min(missao.meta, (Number(missao.progresso_atual) || 0) + incremento);
        const atingiuMeta = novoProgresso >= missao.meta;

        let xpConcedidoStatus = missao.xp_concedido;

        if (atingiuMeta && !missao.concluida) {
            // Concede XP da missão de forma segura
            const refMissao = `missao_${missao.id}_${missao.data_atribuicao}`;
            const resXp = await concederXp(id, 'missao_concluida', refMissao, missao.xp_recompensa);
            if (resXp.concedido) {
                xpConcedidoStatus = true;
            }
            missoesConcluidasAgora.push({
                id: missao.id,
                titulo: missao.titulo,
                xp: missao.xp_recompensa
            });
        }

        await db.updateWhere('missoes_usuario',
            m => Number(m.id) === Number(missao.id),
            m => ({
                ...m,
                progresso_atual: novoProgresso,
                concluida: atingiuMeta ? true : m.concluida,
                data_conclusao: atingiuMeta ? hoje : m.data_conclusao,
                xp_concedido: xpConcedidoStatus
            })
        );
    }

    // Verifica se alguma nova conquista foi desbloqueada com esse avanço
    const novasConquistas = await verificarConquistas(id);

    return {
        missoes_concluidas: missoesConcluidasAgora,
        novas_conquistas: novasConquistas
    };
}

// ============================================================
// 8. GESTÃO E VERIFICAÇÃO DE CONQUISTAS
// ============================================================

/**
 * Consulta todas as conquistas do catálogo, marcando as desbloqueadas pelo estudante.
 */
async function buscarConquistasUsuario(usuarioId) {
    const id = Number(usuarioId);
    if (!id || isNaN(id)) {
        return CATALOGO_CONQUISTAS.map(c => ({ ...c, desbloqueada: false, data_desbloqueio: null }));
    }

    const conquistasUsuario = await db.getTable('conquistas_usuario');
    const minhas = conquistasUsuario.filter(c => Number(c.usuario_id) === id);
    const mapaDesbloqueadas = new Map();
    minhas.forEach(m => mapaDesbloqueadas.set(Number(m.conquista_id), m.data_desbloqueio));

    return CATALOGO_CONQUISTAS.map(c => ({
        ...c,
        desbloqueada: mapaDesbloqueadas.has(c.id),
        data_desbloqueio: mapaDesbloqueadas.get(c.id) || null
    }));
}

/**
 * Verifica os critérios de conquistas com dados reais e desbloqueia as pendentes.
 */
async function verificarConquistas(usuarioId) {
    const id = Number(usuarioId);
    if (!id || isNaN(id)) return [];

    try {
        const [
            respostas,
            redacoes,
            revisoes,
            pomodoros,
            quiz,
            missoes,
            eventosXp,
            conquistasUsuario
        ] = await Promise.all([
            db.getTable('respostas'),
            db.getTable('redacoes'),
            db.getTable('flashcard_revisoes'),
            db.getTable('sessoes_pomodoro'),
            db.getTable('quiz_tentativas'),
            db.getTable('missoes_usuario'),
            db.getTable('xp_eventos'),
            db.getTable('conquistas_usuario')
        ]);

        const jaDesbloqueadas = new Set(
            conquistasUsuario
                .filter(c => Number(c.usuario_id) === id)
                .map(c => Number(c.conquista_id))
        );

        // Estatísticas reais consolidadas
        const minhasRespostas = respostas.filter(r => Number(r.usuario_id) === id);
        const totalQuestoes = minhasRespostas.length;
        const totalAcertos = minhasRespostas.filter(r => r.acertou === true || r.acertou === 1 || String(r.acertou) === 'true').length;

        const totalRedacoes = redacoes.filter(r => Number(r.usuario_id) === id && r.nota !== null && r.nota !== undefined).length;
        const totalRevisoes = revisoes.filter(r => Number(r.usuario_id) === id).length;
        const totalPomodoros = pomodoros.filter(p => Number(p.usuario_id) === id && p.concluida).length;
        const totalQuizAcertos = quiz.filter(q => Number(q.usuario_id) === id && q.acertou).length;
        const missoesConcluidas = missoes.filter(m => Number(m.usuario_id) === id && m.concluida).length;

        const meusEventosXp = eventosXp.filter(e => Number(e.usuario_id) === id);
        const xpTotal = meusEventosXp.reduce((s, e) => s + (Number(e.xp_concedido) || 0), 0);
        const { nivel } = calcularNivel(xpTotal);

        const metricas = {
            total_questoes: totalQuestoes,
            total_acertos: totalAcertos,
            missoes_concluidas: missoesConcluidas,
            nivel: nivel,
            xp_total: xpTotal,
            total_pomodoros: totalPomodoros,
            total_revisoes: totalRevisoes,
            total_redacoes: totalRedacoes,
            total_quiz_acertos: totalQuizAcertos
        };

        const hoje = dataHojeSP();
        const novasDesbloqueadas = [];

        for (const conquista of CATALOGO_CONQUISTAS) {
            if (jaDesbloqueadas.has(conquista.id)) continue;

            const valorAtual = metricas[conquista.criterio] || 0;
            if (valorAtual >= conquista.criterio_valor) {
                await db.insert('conquistas_usuario', {
                    usuario_id: id,
                    conquista_id: conquista.id,
                    data_desbloqueio: hoje
                });
                jaDesbloqueadas.add(conquista.id);
                novasDesbloqueadas.push(conquista);
            }
        }

        return novasDesbloqueadas;
    } catch (err) {
        console.error('[gamificacao] Erro ao verificar conquistas:', err.message);
        return [];
    }
}

// ============================================================
// 9. FLASHCARDS — REPETIÇÃO ESPAÇADA (SM-2 ADAPTADO)
// ============================================================

function calcularProximaRevisao(resultado, intervaloAtual) {
    const atual = Math.max(1, Number(intervaloAtual) || 1);
    switch (resultado) {
        case 'facil':   return Math.max(7, Math.round(atual * 1.6));
        case 'medio':   return 3;
        case 'dificil': return 1;
        default:        return 3;
    }
}

function dataProximaRevisao(diasAFrente) {
    const dias = Math.max(1, Number(diasAFrente) || 1);
    const d = new Date();
    d.setDate(d.getDate() + dias);
    try {
        const formatter = new Intl.DateTimeFormat('pt-BR', {
            timeZone: 'America/Sao_Paulo',
            year: 'numeric',
            month: '2-digit',
            day: '2-digit'
        });
        const parts = formatter.formatToParts(d);
        const dia = parts.find(p => p.type === 'day').value;
        const mes = parts.find(p => p.type === 'month').value;
        const ano = parts.find(p => p.type === 'year').value;
        return `${ano}-${mes}-${dia}`;
    } catch (_) {
        return d.toISOString().slice(0, 10);
    }
}

// ============================================================
// 10. EXPORTS DO MÓDULO
// ============================================================

module.exports = {
    // Data local
    dataHojeSP,

    // Níveis e XP
    NIVEIS,
    RECOMPENSAS,
    calcularNivel,
    buscarXpUsuario,
    concederXp,

    // Missões
    CATALOGO_MISSOES,
    obterOuAtribuirMissoesUsuario,
    registrarProgressoAtividade,

    // Conquistas
    CATALOGO_CONQUISTAS,
    buscarConquistasUsuario,
    verificarConquistas,

    // Flashcards / SM-2
    calcularProximaRevisao,
    dataProximaRevisao
};
