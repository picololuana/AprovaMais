// ============================================================
// gerarQuestoes.js — Geração de questões via Google Gemini
// ============================================================
// Configuração no .env:
//   GEMINI_API_KEY=sua_chave_aqui
//   Obtenha em: https://aistudio.google.com/app/apikey
// ============================================================

'use strict';

const path = require('path');
const dotenv = require('dotenv');
const fs = require('fs');
const crypto = require('crypto');
const { extrairEstatisticasTexto } = require('./estatisticasTexto');

// Caminho absoluto para a raiz do projeto (.env)
const ENV_PATH = path.resolve(__dirname, '../../.env');
dotenv.config({ path: ENV_PATH });

let lastEnvMtime = 0;
try {
    if (fs.existsSync(ENV_PATH)) {
        lastEnvMtime = fs.statSync(ENV_PATH).mtimeMs;
    }
} catch (_) {}

function obterGeminiApiKey() {
    try {
        if (fs.existsSync(ENV_PATH)) {
            const stat = fs.statSync(ENV_PATH);
            if (stat.mtimeMs > lastEnvMtime) {
                lastEnvMtime = stat.mtimeMs;
                dotenv.config({ path: ENV_PATH, override: true });
            }
        }
    } catch (_) {}

    const key = process.env.GEMINI_API_KEY;
    return (key && key.trim()) ? key.trim() : null;
}

const CAMPOS_OBRIGATORIOS = [
    'enunciado',
    'alternativa_a', 'alternativa_b', 'alternativa_c', 'alternativa_d', 'alternativa_e',
    'resposta_correta',
    'explicacao'
];

const RESPOSTAS_VALIDAS = new Set(['A', 'B', 'C', 'D', 'E']);
const DIFICULDADES_VALIDAS = new Set(['facil', 'medio', 'dificil']);

// ============================================================
// UTILITÁRIOS
// ============================================================

function normalizarTexto(texto) {
    return String(texto || '')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')   // remove acentos
        .replace(/[^a-z0-9]/g, '')          // mantém só alfanumérico
        .trim();
}

function hashEnunciado(enunciado) {
    return crypto
        .createHash('sha256')
        .update(normalizarTexto(enunciado))
        .digest('hex')
        .slice(0, 16);
}

function construirSetHashes(questoesExistentes) {
    const set = new Set();
    for (const q of questoesExistentes) {
        if (q.enunciado) set.add(hashEnunciado(q.enunciado));
    }
    return set;
}

function isDuplicada(questao, hashesExistentes) {
    return hashesExistentes.has(hashEnunciado(questao.enunciado));
}

function normalizarDificuldade(dificuldade) {
    return String(dificuldade || 'medio')
        .trim()
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '');
}

function validarQuestao(q) {
    for (const campo of CAMPOS_OBRIGATORIOS) {
        if (!q[campo] || String(q[campo]).trim() === '') {
            return { valida: false, motivo: `Campo ausente ou vazio: ${campo}` };
        }
    }
    const rc = String(q.resposta_correta).trim().toUpperCase();
    if (!RESPOSTAS_VALIDAS.has(rc)) {
        return { valida: false, motivo: `resposta_correta inválida: "${rc}"` };
    }
    const dif = normalizarDificuldade(q.dificuldade);
    if (!DIFICULDADES_VALIDAS.has(dif)) {
        return { valida: false, motivo: `dificuldade inválida: "${dif}"` };
    }
    return { valida: true };
}

// ============================================================
// PROMPT
// ============================================================

function construirPrompt(disciplina, assunto, dificuldade, quantidade) {
    const descDif =
        dificuldade === 'facil'
            ? 'Nível fácil: conceitos básicos e diretos, cálculo simples.'
            : dificuldade === 'dificil'
                ? 'Nível difícil: raciocínio aprofundado, múltiplas etapas, conceitos avançados.'
                : 'Nível médio: exige raciocínio lógico e aplicação de conceitos.';

    const linhas = [
        'Você é um especialista em criação de questões para o ENEM e vestibulares brasileiros.',
        '',
        `Gere exatamente ${quantidade} questões de múltipla escolha sobre:`,
        `- Disciplina: ${disciplina}`,
        `- Assunto: ${assunto}`,
        `- Dificuldade: ${dificuldade} — ${descDif}`,
        '- Estilo: ENEM (questões contextualizadas, interdisciplinares quando possível)',
        '',
        'REGRAS OBRIGATÓRIAS:',
        '1. Cada questão deve ter 5 alternativas (A, B, C, D, E)',
        '2. Apenas UMA alternativa é correta',
        '3. Inclua sempre uma explicação clara e didática da resposta correta',
        '4. As questões devem ser ORIGINAIS — não repita enunciados existentes',
        '5. Varie os tipos: cálculo, interpretação, conceitual, aplicação prática',
        '6. Responda SOMENTE com JSON puro, sem texto adicional, sem markdown',
        '',
        `Retorne um array JSON com exatamente ${quantidade} objetos no formato abaixo:`,
        '[{ "enunciado": "...", "alternativa_a": "...", "alternativa_b": "...", "alternativa_c": "...", "alternativa_d": "...", "alternativa_e": "...", "resposta_correta": "A", "dificuldade": "' + dificuldade + '", "vestibular": "ENEM", "ano": null, "explicacao": "..." }]',
        '',
        'Responda APENAS com o array JSON. Nenhum texto antes ou depois.'
    ];
    return linhas.join('\n');
}

// ============================================================
// CHAMADA AO GEMINI
function sanitizarMensagemErro(msg) {
    const key = obterGeminiApiKey();
    let s = String(msg || '');
    if (key && key.trim()) {
        s = s.replaceAll(key, '***');
    }
    return s.replace(/AIza[0-9A-Za-z-_]{35}/g, '***');
}

// ============================================================
// CHAMADA AO GEMINI
// ============================================================

async function chamarGemini(prompt, opcoes = {}) {
    const apiKey = obterGeminiApiKey();
    if (!apiKey || apiKey.trim() === '') {
        const erro = new Error('GEMINI_API_KEY não configurada no arquivo .env.');
        erro.codigo = 'CHAVE_NAO_CONFIGURADA';
        throw erro;
    }

    const { GoogleGenerativeAI } = require('@google/generative-ai');
    const genAI = new GoogleGenerativeAI(apiKey.trim());

    // Modelos ativos e validados na API v1beta do Google Gemini
    const modelos = [
        process.env.GEMINI_MODEL,
        'gemini-3.5-flash',
        'gemini-3.5-flash-lite',
        'gemini-3.6-flash',
        'gemini-3.1-flash-lite',
        'gemini-3.7-flash',
        'gemini-3.8-flash'
    ].filter(Boolean);

    let ultimoErro = null;

    for (const nomeModelo of modelos) {
        try {
            const configModelo = { model: nomeModelo };
            if (opcoes.generationConfig) {
                configModelo.generationConfig = opcoes.generationConfig;
            }
            const model = genAI.getGenerativeModel(configModelo);
            const result = await model.generateContent(prompt);
            return result.response.text();
        } catch (err) {
            const msgErro = sanitizarMensagemErro(err.message || String(err));
            ultimoErro = new Error(msgErro);
            // Se for erro definitivo de autenticação, interrompe imediatamente
            if (msgErro.includes('API_KEY_INVALID') || msgErro.includes('API key not valid') || msgErro.includes('403')) {
                const erroAuth = new Error('Chave de API do Gemini inválida ou sem permissão.');
                erroAuth.codigo = 'CHAVE_INVALIDA';
                throw erroAuth;
            }
        }
    }

    throw ultimoErro || new Error('Não foi possível obter resposta dos modelos do Gemini.');
}

function parsearResposta(texto) {
    // Remove blocos markdown que o modelo pode incluir
    let limpo = texto.trim()
        .replace(/^```json\s*/i, '').replace(/\s*```$/i, '')
        .replace(/^```\s*/i,     '').replace(/\s*```$/i, '');

    const tentarParse = (str) => {
        const parsed = JSON.parse(str);
        if (!Array.isArray(parsed)) throw new Error('Resposta da IA não é um array JSON');
        return parsed;
    };

    try {
        return tentarParse(limpo);
    } catch (errOriginal) {
        // Fallback 1: extrai apenas o array JSON [ ... ] caso haja texto ao redor
        const ini = limpo.indexOf('[');
        const fim = limpo.lastIndexOf(']');
        if (ini !== -1 && fim > ini) {
            limpo = limpo.slice(ini, fim + 1);
        }
        try {
            return tentarParse(limpo);
        } catch (_) {
            // Fallback 2: corrige barras invertidas não escapadas (comuns em fórmulas LaTeX como \frac, \sqrt)
            const reparado = limpo.replace(/\\(?!["\\/bfnrtu])/g, '\\\\');
            try {
                return tentarParse(reparado);
            } catch (errFinal) {
                throw new Error(`Falha ao parsear resposta da IA: ${errOriginal.message}\nResposta (primeiros 400 chars): ${texto.slice(0, 400)}`);
            }
        }
    }
}

// ============================================================
// FUNÇÃO PRINCIPAL
// ============================================================

/**
 * Gera questões via Gemini, filtra duplicatas e retorna prontas para inserção.
 *
 * @param {object} opcoes
 * @param {string}   opcoes.disciplina          - Nome da disciplina (ex: "Matemática")
 * @param {string}   opcoes.assunto             - Nome do assunto (ex: "Álgebra")
 * @param {number}   opcoes.assunto_id          - ID do assunto no banco
 * @param {string}   [opcoes.dificuldade]       - "facil"|"medio"|"dificil" (padrão: "medio")
 * @param {number}   [opcoes.quantidade]        - Quantas questões gerar (padrão: 10)
 * @param {Array}    [opcoes.questoesExistentes]- Questões já no banco para este assunto
 * @returns {Promise<Array>} Questões validadas, sem duplicatas, prontas para db.insertMany
 */
async function gerarQuestoes({
    disciplina,
    assunto,
    assunto_id,
    dificuldade = 'medio',
    quantidade = 10,
    questoesExistentes = []
}) {
    if (!disciplina || !assunto || !assunto_id) {
        throw new Error('gerarQuestoes: disciplina, assunto e assunto_id são obrigatórios.');
    }

    const dif = DIFICULDADES_VALIDAS.has(dificuldade) ? dificuldade : 'medio';
    const hashesExistentes = construirSetHashes(questoesExistentes);

    // Solicita extra para compensar possíveis descartes por validação
    const quantidadeExtra = Math.ceil(quantidade * 1.4);

    const prompt = construirPrompt(disciplina, assunto, dif, quantidadeExtra);
    console.log(`[gerarQuestoes] Solicitando ${quantidadeExtra} questões à IA: ${disciplina} > ${assunto} (${dif})`);

    const { SchemaType } = require('@google/generative-ai');
    const textoResposta = await chamarGemini(prompt, {
        generationConfig: {
            responseMimeType: 'application/json',
            responseSchema: {
                type: SchemaType.ARRAY,
                items: {
                    type: SchemaType.OBJECT,
                    properties: {
                        enunciado: { type: SchemaType.STRING },
                        alternativa_a: { type: SchemaType.STRING },
                        alternativa_b: { type: SchemaType.STRING },
                        alternativa_c: { type: SchemaType.STRING },
                        alternativa_d: { type: SchemaType.STRING },
                        alternativa_e: { type: SchemaType.STRING },
                        resposta_correta: { type: SchemaType.STRING },
                        dificuldade: { type: SchemaType.STRING },
                        vestibular: { type: SchemaType.STRING },
                        ano: { type: SchemaType.INTEGER, nullable: true },
                        explicacao: { type: SchemaType.STRING }
                    },
                    required: [
                        'enunciado',
                        'alternativa_a', 'alternativa_b', 'alternativa_c', 'alternativa_d', 'alternativa_e',
                        'resposta_correta',
                        'dificuldade',
                        'explicacao'
                    ]
                }
            }
        }
    });
    const questoesGeradas = parsearResposta(textoResposta);
    console.log(`[gerarQuestoes] IA retornou ${questoesGeradas.length} questões. Validando e filtrando...`);

    const questoesValidas = [];
    const hashesNovos = new Set(); // evita duplicatas dentro do próprio lote gerado

    for (const q of questoesGeradas) {
        const { valida, motivo } = validarQuestao(q);
        if (!valida) {
            console.warn(`[gerarQuestoes] Descartada (validação): ${motivo}`);
            continue;
        }
        if (isDuplicada(q, hashesExistentes)) {
            console.warn('[gerarQuestoes] Descartada (duplicata com banco)');
            continue;
        }
        const hashNovo = hashEnunciado(q.enunciado);
        if (hashesNovos.has(hashNovo)) {
            console.warn('[gerarQuestoes] Descartada (duplicata interna no lote)');
            continue;
        }
        hashesNovos.add(hashNovo);

        questoesValidas.push({
            assunto_id:     Number(assunto_id),
            enunciado:      String(q.enunciado).trim(),
            alternativa_a:  String(q.alternativa_a).trim(),
            alternativa_b:  String(q.alternativa_b).trim(),
            alternativa_c:  String(q.alternativa_c).trim(),
            alternativa_d:  String(q.alternativa_d).trim(),
            alternativa_e:  String(q.alternativa_e).trim(),
            resposta_correta: String(q.resposta_correta).trim().toUpperCase(),
            dificuldade:    normalizarDificuldade(q.dificuldade || dif),
            vestibular:     q.vestibular ? String(q.vestibular).trim() : 'ENEM',
            ano:            q.ano ? Number(q.ano) : null,
            explicacao:     String(q.explicacao).trim(),
            gerada_por_ia:  true,
            data_geracao:   new Date().toISOString()
        });

        if (questoesValidas.length >= quantidade) break;
    }

    console.log(`[gerarQuestoes] ${questoesValidas.length} questões válidas e únicas prontas para salvar.`);
    return questoesValidas;
}

// ============================================================
// GERAÇÃO DE ORIENTAÇÃO PERSONALIZADA DE ESTUDOS (GEMINI)
// ============================================================

function construirPromptOrientacao(dados) {
    const linhas = [
        'Você é um assistente educacional de alto nível integrado à plataforma Aprova+, especialista em preparação para o ENEM e vestibulares brasileiros.',
        'Sua missão é gerar orientações personalizadas de estudo com base ESTRITAMENTE nos dados estatísticos reais de desempenho do estudante fornecidos abaixo.',
        '',
        'DIRETRIZES PEDAGÓGICAS E REGRAS ESTRITAS:',
        '1. NUNCA invente estatísticas, notas, matérias que o aluno não estudou, tempo disponível ou progresso fictício.',
        '2. NUNCA garanta aprovação ou faça afirmações infundadas.',
        '3. Níveis de aproveitamento adotados pelo Aprova+:',
        '   - Menos de 40%: dificuldade crítica (prioridade máxima de reforço).',
        '   - De 40% a 59%: necessidade de reforço (prioridade média).',
        '   - De 60% a 79%: desenvolvimento (bom progresso, consolidar).',
        '   - 80% ou mais: domínio ou aprofundamento.',
        '4. Confiabilidade da amostra: se um assunto tiver menos de 3 questões respondidas (indicado como confiabilidade "insuficiente"), NÃO afirme que o estudante tem dificuldade consolidada; explique que a amostra é reduzida e recomende uma avaliação complementar.',
        '5. Gere até 3 recomendações de estudo, ordenadas por prioridade. Priorize assuntos com dificuldade crítica (< 40%) e dados suficientes, seguidos por assuntos em reforço (40-59%). Se não houver assuntos em dificuldade, recomende aprofundamento nos assuntos em desenvolvimento.',
        '6. Para cada recomendação, utilize OBRIGATORIAMENTE o "assunto_id" numérico fornecido na lista de assuntos e preencha:',
        '   - assunto_id: número inteiro correspondente ao assunto nos dados;',
        '   - assunto_nome: nome exato do assunto;',
        '   - disciplina_nome: nome da disciplina correspondente;',
        '   - prioridade: "Alta" (se < 40%), "Média" (se 40% a 59%) ou "Normal" (demais);',
        '   - justificativa: explicação pedagógica clara baseada no aproveitamento real;',
        '   - como_estudar: sugestão prática de estudo (ex.: revisão teórica, resolução de erros, mapas mentais, simulados rápidos).',
        '7. Reconhecimento equilibrado dos pontos fortes: liste conteúdos com bom domínio (aproveitamento >= 70% com amostra confiável). Se não houver evidências suficientes de pontos fortes, mantenha uma lista vazia ou reconheça o progresso sem inventar.',
        '8. Próxima sessão de estudos: sugira uma distribuição de tempo viável e realista (ex.: 45 a 60 minutos, ou proporcional ao tempo semanal disponível quando informado no plano ativo).',
        '9. Responda ESTRITAMENTE com um objeto JSON válido, sem qualquer texto introdutório ou markdown extra.',
        '',
        'DADOS REAIS AGREGADOS DO ESTUDANTE:',
        JSON.stringify(dados, null, 2),
        '',
        'FORMATO JSON OBRIGATÓRIO:',
        '{',
        '  "resumo": "Explicação curta e encorajadora sobre os principais pontos de atenção e momento atual do estudante.",',
        '  "pontos_fortes": ["Descrição pontual do ponto forte 1 com evidência real", "..."],',
        '  "recomendacoes": [',
        '    {',
        '      "assunto_id": 12,',
        '      "assunto_nome": "Nome do Assunto",',
        '      "disciplina_nome": "Nome da Disciplina",',
        '      "prioridade": "Alta",',
        '      "justificativa": "Justificativa pedagógica compreensível baseada nos erros e taxa de acerto.",',
        '      "como_estudar": "Sugestão prática de método de estudo (teoria, questões comentadas, revisão de erros).',
        '    }',
        '  ],',
        '  "proxima_sessao": {',
        '    "tempo_estimado_minutos": 60,',
        '    "foco_principal": "Nome do foco da próxima sessão",',
        '    "etapas": [',
        '      "15 min: Revisão dos erros cometidos",',
        '      "35 min: Resolução de novas questões práticas",',
        '      "10 min: Síntese dos pontos-chave"',
        '    ]',
        '  },',
        '  "observacoes": "Observação educacional final sobre constância e monitoramento contínuo."',
        '}'
    ];
    return linhas.join('\n');
}

function parsearRespostaOrientacao(texto) {
    let limpo = String(texto || '').trim();
    limpo = limpo.replace(/^```json\s*/i, '').replace(/^```\s*/i, '').replace(/\s*```$/i, '').trim();

    // Tenta isolar o bloco JSON principal
    const matchJson = limpo.match(/\{[\s\S]*\}/);
    if (matchJson) {
        limpo = matchJson[0];
    }

    try {
        const parsed = JSON.parse(limpo);
        if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
            throw new Error('A resposta da IA não é um objeto JSON válido.');
        }
        return parsed;
    } catch (err) {
        throw new Error(`Falha ao decodificar JSON da resposta da IA: ${err.message}\nResposta: ${texto.slice(0, 300)}`);
    }
}

function validarOrientacaoIA(dadosIA, mapAssuntosValidos) {
    if (!dadosIA || typeof dadosIA !== 'object') {
        throw new Error('Formato inválido retornado pela IA.');
    }

    const resumo = String(dadosIA.resumo || '').trim();
    if (!resumo) {
        throw new Error('Campo "resumo" ausente na resposta da IA.');
    }

    const pontosFortes = Array.isArray(dadosIA.pontos_fortes)
        ? dadosIA.pontos_fortes.map(p => String(p).trim()).filter(Boolean).slice(0, 4)
        : [];

    const recomendacoes = [];
    if (Array.isArray(dadosIA.recomendacoes)) {
        for (const rec of dadosIA.recomendacoes.slice(0, 3)) {
            let id = Number(rec.assunto_id);
            let info = mapAssuntosValidos.get(id);

            // Se o modelo retornou ID inexistente, busca pelo nome exato ou normalizado
            if (!info && rec.assunto_nome) {
                const nomeNorm = normalizarTexto(rec.assunto_nome);
                for (const [aId, aObj] of mapAssuntosValidos.entries()) {
                    if (normalizarTexto(aObj.nome) === nomeNorm) {
                        id = aId;
                        info = aObj;
                        break;
                    }
                }
            }

            // Fallback para assunto válido se houver disponíveis
            if (!info && mapAssuntosValidos.size > 0) {
                const primeiroValido = Array.from(mapAssuntosValidos.values())[0];
                id = primeiroValido.id;
                info = primeiroValido;
            }

            if (info) {
                const prioridade = ['Alta', 'Média', 'Normal'].includes(rec.prioridade)
                    ? rec.prioridade
                    : (info.percentual < 40 ? 'Alta' : 'Média');

                recomendacoes.push({
                    assunto_id: id,
                    assunto_nome: info.nome || String(rec.assunto_nome || '').trim(),
                    disciplina_nome: info.disciplina_nome || String(rec.disciplina_nome || 'Geral').trim(),
                    prioridade,
                    justificativa: String(rec.justificativa || '').trim() || `Aproveitamento de ${info.percentual || 0}% em ${info.total || 0} questão(ões).`,
                    como_estudar: String(rec.como_estudar || '').trim() || 'Revisar os tópicos essenciais e realizar exercícios práticos com correção comentada.'
                });
            }
        }
    }

    let proximaSessao = null;
    if (dadosIA.proxima_sessao && typeof dadosIA.proxima_sessao === 'object') {
        const ps = dadosIA.proxima_sessao;
        proximaSessao = {
            tempo_estimado_minutos: Number(ps.tempo_estimado_minutos) || 60,
            foco_principal: String(ps.foco_principal || 'Reforço de conteúdos').trim(),
            etapas: Array.isArray(ps.etapas)
                ? ps.etapas.map(e => String(e).trim()).filter(Boolean)
                : [
                    '15 min: Revisão teórica de conceitos-chave',
                    '35 min: Prática de questões com foco nos erros',
                    '10 min: Revisão das resoluções comentadas'
                ]
        };
    } else {
        proximaSessao = {
            tempo_estimado_minutos: 60,
            foco_principal: recomendacoes.length > 0 ? recomendacoes[0].assunto_nome : 'Prática geral',
            etapas: [
                '15 min: Revisão teórica de conceitos-chave',
                '35 min: Prática de questões com foco nos erros',
                '10 min: Revisão das resoluções comentadas'
            ]
        };
    }

    const observacoes = String(dadosIA.observacoes || '').trim();

    return {
        resumo,
        pontos_fortes: pontosFortes,
        recomendacoes,
        proxima_sessao: proximaSessao,
        observacoes
    };
}

/**
 * Gera orientação de estudos personalizada baseada nos dados do estudante via Gemini.
 *
 * @param {object} dadosEstudante
 * @returns {Promise<object>} Objeto validado com resumo, pontos_fortes, recomendacoes, proxima_sessao, observacoes
 */
async function gerarOrientacaoEstudo(dadosEstudante) {
    if (!dadosEstudante) {
        throw new Error('dadosEstudante é obrigatório para gerar orientação.');
    }

    // Se o estudante não respondeu nenhuma questão, retorna orientação inicial sem inventar dados
    if (!dadosEstudante.total_questoes || dadosEstudante.total_questoes === 0) {
        return {
            resumo: 'Você ainda não registrou respostas no Aprova+. Para que possamos gerar um diagnóstico preciso com a IA, comece resolvendo questões nas disciplinas do seu interesse.',
            pontos_fortes: [],
            recomendacoes: [],
            proxima_sessao: {
                tempo_estimado_minutos: 45,
                foco_principal: 'Diagnóstico Inicial de Estudos',
                etapas: [
                    '10 min: Navegue pela área de Estudar e selecione uma disciplina',
                    '25 min: Resolva pelo menos 5 questões para mapear seu nível inicial',
                    '10 min: Retorne a esta página para gerar sua primeira orientação personalizada com IA'
                ]
            },
            observacoes: 'À medida que você resolve questões, o sistema identifica seus pontos fortes e mapeia exatamente onde focar seu tempo de estudo.'
        };
    }

    const prompt = construirPromptOrientacao(dadosEstudante);
    console.log(`[gerarOrientacaoEstudo] Solicitando orientação ao Gemini (${dadosEstudante.total_questoes} questões analisadas)`);

    const textoResposta = await chamarGemini(prompt, {
        generationConfig: {
            temperature: 0.2
        }
    });

    const parsed = parsearRespostaOrientacao(textoResposta);

    // Mapeamento dos assuntos válidos
    const mapAssuntosValidos = new Map();
    if (Array.isArray(dadosEstudante.assuntos_avaliados)) {
        for (const a of dadosEstudante.assuntos_avaliados) {
            mapAssuntosValidos.set(Number(a.id), a);
        }
    }

    const orientacaoValidada = validarOrientacaoIA(parsed, mapAssuntosValidos);
    console.log(`[gerarOrientacaoEstudo] Orientação validada com sucesso (${orientacaoValidada.recomendacoes.length} recomendações)`);

    return orientacaoValidada;
}

// ============================================================
// CORREÇÃO DE REDAÇÃO APROFUNDADA (ENEM 5 COMPETÊNCIAS)
// ============================================================

function construirPromptCorrecaoRedacao(tema, texto, stats) {
    return [
        'Você é um corretor e avaliador pedagógico especialista em redações do ENEM (Exame Nacional do Ensino Médio).',
        'Avalie a redação abaixo conforme os 5 eixos de competência oficiais do ENEM, gerando um diagnóstico aprofundado, identificação criteriosa de desvios gramaticais e perfil de escrita.',
        '',
        `TEMA: "${tema}"`,
        '',
        `MÉTRICAS DETERMINÍSTICAS DO TEXTO:`,
        `- Palavras totais: ${stats.total_palavras}`,
        `- Parágrafos: ${stats.total_paragrafos}`,
        `- Períodos/frases: ${stats.total_frases}`,
        `- Caracteres: ${stats.caracteres_com_espaco}`,
        '',
        `TEXTO DA REDAÇÃO:`,
        '---',
        texto,
        '---',
        '',
        'DIRETRIZES FUNDAMENTAIS:',
        '1. SEJA JUSTO, CRITERIOSO E PEDAGÓGICO. A nota de cada competência é um valor inteiro de 0 a 200 (múltiplos usuais do ENEM: 0, 40, 80, 120, 160, 200).',
        '2. NOTA TOTAL: soma exata das 5 competências (0 a 1000).',
        '3. COMPETÊNCIA 1 — DESVIOS DA NORMA CULTA:',
        '   - Identifique desvios reais de gramática, ortografia, acentuação, pontuação, crase, concordância verbal/nominal, regência verbal/nominal, colocação pronominal, inadequação de registro ou construção sintática.',
        '   - REGRA DE OURO: NÃO invente desvios! Se o texto estiver correto e sem desvios, retorne "erros_gramaticais": [].',
        '   - O campo "trecho_original" DEVE ser uma cópia exata do trecho como escrito na redação.',
        '   - Diferencie "desvio_gramatical" (erro real objetivo) de "sugestao_estilo" (construção gramaticalmente válida mas com oportunidade de melhoria) e "alternativa_fluidez".',
        '4. COMPETÊNCIAS 2 A 5: avalie com critérios específicos do ENEM (aderência temática, repertório sociocultural legitimado/produtivo, consistência argumentativa, conectivos inter/intraparágrafos e os 5 elementos da proposta de intervenção: agente, ação, meio/modo, efeito e detalhamento).',
        '5. PERFIL DE ESCRITA: avalie cada um dos 8 eixos em "Inicial", "Em desenvolvimento", "Bom" ou "Avançado", com justificativa curta baseada em evidências do texto.',
        '6. Retorne EXCLUSIVAMENTE um objeto JSON válido sem markdown e sem comentários.',
        '',
        'ESTRUTURA JSON EXIGIDA:',
        '{',
        '  "nota_c1": <0-200>,',
        '  "nota_c2": <0-200>,',
        '  "nota_c3": <0-200>,',
        '  "nota_c4": <0-200>,',
        '  "nota_c5": <0-200>,',
        '  "nota_total": <soma>,',
        '  "nivel": "<Insuficiente|Fraco|Regular|Bom|Muito Bom|Excelente>",',
        '  "feedback_c1": "<comentário geral sobre norma culta>",',
        '  "feedback_c2": "<comentário geral sobre tema e repertório>",',
        '  "feedback_c3": "<comentário geral sobre argumentação e projeto de texto>",',
        '  "feedback_c4": "<comentário geral sobre coesão e conectivos>",',
        '  "feedback_c5": "<comentário geral sobre proposta de intervenção>",',
        '  "erros_gramaticais": [',
        '    {',
        '      "trecho_original": "<trecho exato do texto>",',
        '      "termo_destaque": "<palavra ou expressão com desvio>",',
        '      "categoria": "<Ortografia|Acentuação|Pontuação|Concordância Verbal|Concordância Nominal|Regência Verbal|Regência Nominal|Crase|Colocação Pronominal|Inadequação de Registro|Construção Sintática|Outros>",',
        '      "tipo_gravidade": "<desvio_gramatical|sugestao_estilo|alternativa_fluidez>",',
        '      "explicacao": "<explicação da regra gramatical>",',
        '      "sugestao": "<como corrigir pontualmente>",',
        '      "frase_corrigida": "<frase completa corrigida>"',
        '    }',
        '  ],',
        '  "analise_competencias": {',
        '    "c1": {',
        '      "diagnostico": "<diagnóstico detalhado>",',
        '      "aspectos_positivos": ["<ponto 1>"],',
        '      "pontos_atencao": ["<ponto 1>"],',
        '      "orientacoes_praticas": "<dica prática de estudo>"',
        '    },',
        '    "c2": {',
        '      "aderencia_tema": "<Total|Parcial|Tangenciamento|Fuga>",',
        '      "repertorio_sociocultural": "<Legitimado e produtivo|Legitimado mas pouco produtivo|Apenas motivadores|Ausente>",',
        '      "desenvolvimento_genero": "<Dissertativo-argumentativo consistente|Parcialmente expositivo|Inadequado>",',
        '      "diagnostico": "<análise detalhada do tema e repertório>",',
        '      "aspectos_positivos": ["<ponto 1>"],',
        '      "pontos_atencao": ["<ponto 1>"],',
        '      "orientacoes_praticas": "<orientação>"',
        '    },',
        '    "c3": {',
        '      "clareza_tese": "<Explícita e bem definida|Pouco evidente|Indefinida>",',
        '      "qualidade_argumentos": "<Consistentes e articulados|Pouco desenvolvidos|Superficiais>",',
        '      "projeto_texto": "<Estratégico com progressão clara|Com lacunas pontuais|Desorganizado>",',
        '      "diagnostico": "<análise da tese e argumentação>",',
        '      "aspectos_positivos": ["<ponto 1>"],',
        '      "pontos_atencao": ["<ponto 1>"],',
        '      "orientacoes_praticas": "<orientação>"',
        '    },',
        '    "c4": {',
        '      "repertorio_coesivo": "<Diversificado e sem repetições|Adequado com repetições pontuais|Restrito ou monótono>",',
        '      "articulacao_paragrafos": "<Fluida com operadores interparágrafos|Parcialmente articulada|Transições abruptas>",',
        '      "diagnostico": "<análise de coesão intra e interparágrafos>",',
        '      "aspectos_positivos": ["<ponto 1>"],',
        '      "pontos_atencao": ["<ponto 1>"],',
        '      "orientacoes_praticas": "<orientação>"',
        '    },',
        '    "c5": {',
        '      "elementos": {',
        '        "agente": { "presente": true, "descricao": "<quem fará>" },',
        '        "acao": { "presente": true, "descricao": "<o que fará>" },',
        '        "meio_modo": { "presente": true, "descricao": "<como fará>" },',
        '        "efeito": { "presente": true, "descricao": "<para que fará>" },',
        '        "detalhamento": { "presente": true, "descricao": "<detalhe adicional de um elemento>" }',
        '      },',
        '      "total_elementos_presentes": <0-5>,',
        '      "direitos_humanos": "<Respeitados|Violação identificada>",',
        '      "diagnostico": "<análise da proposta de intervenção>",',
        '      "aspectos_positivos": ["<ponto 1>"],',
        '      "pontos_atencao": ["<ponto 1>"],',
        '      "orientacoes_praticas": "<orientação>"',
        '    }',
        '  },',
        '  "perfil_escrita": {',
        '    "complexidade_textual": { "nivel": "<Inicial|Em desenvolvimento|Bom|Avançado>", "justificativa": "<motivo>" },',
        '    "coesao": { "nivel": "<Inicial|Em desenvolvimento|Bom|Avançado>", "justificativa": "<motivo>" },',
        '    "coerencia": { "nivel": "<Inicial|Em desenvolvimento|Bom|Avançado>", "justificativa": "<motivo>" },',
        '    "diversidade_vocabular": { "nivel": "<Inicial|Em desenvolvimento|Bom|Avançado>", "justificativa": "<motivo>" },',
        '    "formalidade_registro": { "nivel": "<Inicial|Em desenvolvimento|Bom|Avançado>", "justificativa": "<motivo>" },',
        '    "clareza": { "nivel": "<Inicial|Em desenvolvimento|Bom|Avançado>", "justificativa": "<motivo>" },',
        '    "desenvolvimento_argumentativo": { "nivel": "<Inicial|Em desenvolvimento|Bom|Avançado>", "justificativa": "<motivo>" },',
        '    "adequacao_tema": { "nivel": "<Inicial|Em desenvolvimento|Bom|Avançado>", "justificativa": "<motivo>" }',
        '  },',
        '  "recomendacoes_melhoria": ["<recomendação 1>", "<recomendação 2>", "<recomendação 3>"],',
        '  "pontos_positivos": ["<ponto 1>", "<ponto 2>"],',
        '  "pontos_melhoria": ["<ponto 1>", "<ponto 2>"],',
        '  "resumo_geral": "<síntese encorajadora>"',
        '}'
    ].join('\n');
}

function parsearCorrecaoRedacao(texto) {
    let limpo = String(texto || '').trim();
    limpo = limpo.replace(/^```json\s*/i, '').replace(/^```\s*/i, '').replace(/\s*```$/i, '').trim();
    const match = limpo.match(/\{[\s\S]*\}/);
    if (match) limpo = match[0];
    try {
        const parsed = JSON.parse(limpo);
        if (typeof parsed !== 'object' || parsed === null) throw new Error('Não é objeto JSON.');
        return parsed;
    } catch (err) {
        throw new Error(`Falha ao decodificar JSON da correção: ${err.message}\nResposta: ${texto.slice(0, 300)}`);
    }
}

function validarCorrecaoRedacao(dadosBrutos, textoOriginal, statsDeterminadas) {
    const dados = (dadosBrutos && typeof dadosBrutos === 'object') ? dadosBrutos : {};
    const d = dados;
    const chaves = ['c1', 'c2', 'c3', 'c4', 'c5'];

    const resultado = {};

    let somaCalculada = 0;
    resultado.competencias = {};

    for (const c of chaves) {
        const campoNota = `nota_${c}`;
        const valorBruto = d[campoNota] ?? d[c] ?? d.competencias?.[c]?.nota ?? 0;
        const valor = Math.min(200, Math.max(0, Math.round(Number(valorBruto) || 0)));
        resultado[campoNota] = valor;
        somaCalculada += valor;

        const campoFeedback = `feedback_${c}`;
        const feedbackBruto = d[campoFeedback] ?? d[c]?.comentario ?? d.competencias?.[c]?.comentario ?? '';
        resultado[campoFeedback] = String(feedbackBruto || '').trim() || 'Avaliação da competência processada com sucesso.';

        resultado.competencias[c] = {
            nota: valor,
            comentario: resultado[campoFeedback]
        };
    }

    // Regra mandatória: total é SEMPRE a soma exata das 5 competências
    resultado.nota_total = somaCalculada;

    const niveisValidos = ['Insuficiente', 'Fraco', 'Regular', 'Bom', 'Muito Bom', 'Excelente'];
    const nivelIA = String(d.nivel || '').trim();
    if (niveisValidos.includes(nivelIA)) {
        resultado.nivel = nivelIA;
    } else {
        if (somaCalculada < 200)       resultado.nivel = 'Insuficiente';
        else if (somaCalculada < 400)  resultado.nivel = 'Fraco';
        else if (somaCalculada < 600)  resultado.nivel = 'Regular';
        else if (somaCalculada < 750)  resultado.nivel = 'Bom';
        else if (somaCalculada < 900)  resultado.nivel = 'Muito Bom';
        else                           resultado.nivel = 'Excelente';
    }


    // Sanitização rigorosa de erros gramaticais (C1)
    const categoriasValidas = new Set([
        'Ortografia', 'Acentuação', 'Pontuação', 'Concordância Verbal',
        'Concordância Nominal', 'Regência Verbal', 'Regência Nominal',
        'Crase', 'Colocação Pronominal', 'Inadequação de Registro',
        'Construção Sintática', 'Outros'
    ]);
    const tiposGravidade = new Set(['desvio_gramatical', 'sugestao_estilo', 'alternativa_fluidez']);

    const errosProcessados = [];
    if (Array.isArray(dados.erros_gramaticais)) {
        for (const item of dados.erros_gramaticais.slice(0, 20)) {
            if (!item || typeof item !== 'object') continue;
            const trechoOriginal = String(item.trecho_original || '').trim();
            if (!trechoOriginal) continue;

            const termoDestaque = String(item.termo_destaque || '').trim() || trechoOriginal;
            let categoria = String(item.categoria || 'Outros').trim();
            if (!categoriasValidas.has(categoria)) categoria = 'Outros';

            let tipoGravidade = String(item.tipo_gravidade || 'desvio_gramatical').trim();
            if (!tiposGravidade.has(tipoGravidade)) tipoGravidade = 'desvio_gramatical';

            const explicacao = String(item.explicacao || '').trim() || 'Desvio identificado na aplicação da norma culta.';
            const sugestao = String(item.sugestao || '').trim() || 'Rever a redação do trecho.';
            const fraseCorrigida = String(item.frase_corrigida || '').trim() || sugestao;

            errosProcessados.push({
                trecho_original: trechoOriginal,
                termo_destaque: termoDestaque,
                categoria,
                tipo_gravidade: tipoGravidade,
                explicacao,
                sugestao,
                frase_corrigida: fraseCorrigida
            });
        }
    }
    resultado.erros_gramaticais = errosProcessados;

    // Estatísticas determinísticas calculadas diretamente do texto original
    const stats = statsDeterminadas || extrairEstatisticasTexto(textoOriginal);
    resultado.estatisticas_textuais = {
        ...stats,
        total_desvios_gramaticais: errosProcessados.length
    };
    delete resultado.estatisticas_textuais.conectivos; // mantém isolado na chave própria

    resultado.conectivos_identificados = stats.conectivos || {
        total_conectivos: 0,
        conectivos_unicos: 0,
        avaliacao_repertorio: 'Inicial',
        principais_conectivos: [],
        todos_conectivos: []
    };

    // Diagnósticos aprofundados C1 a C5
    const ac = (dados.analise_competencias && typeof dados.analise_competencias === 'object')
        ? dados.analise_competencias
        : {};

    const sanitizarLista = (arr, max = 4) => Array.isArray(arr)
        ? arr.map(x => String(x).trim()).filter(Boolean).slice(0, max)
        : [];

    const extrairDescElementoC5 = (el, fallback) => {
        if (!el) return fallback;
        if (typeof el === 'string') return el.trim() || fallback;
        if (typeof el === 'object') return String(el.descricao || el.texto || fallback).trim();
        return fallback;
    };
    const extrairPresencaElementoC5 = (el) => {
        if (!el) return false;
        if (typeof el === 'string') return el.trim().length > 0;
        if (typeof el === 'object') return Boolean(el.presente ?? (el.descricao ? true : false));
        return true;
    };

    const elAgente = {
        presente: extrairPresencaElementoC5(ac.c5?.elementos?.agente),
        descricao: extrairDescElementoC5(ac.c5?.elementos?.agente, 'Agente interventor indicado')
    };
    const elAcao = {
        presente: extrairPresencaElementoC5(ac.c5?.elementos?.acao),
        descricao: extrairDescElementoC5(ac.c5?.elementos?.acao, 'Ação prática definida')
    };
    const elMeio = {
        presente: extrairPresencaElementoC5(ac.c5?.elementos?.meio_modo || ac.c5?.elementos?.meio),
        descricao: extrairDescElementoC5(ac.c5?.elementos?.meio_modo || ac.c5?.elementos?.meio, 'Meio de execução apresentado')
    };
    const elEfeito = {
        presente: extrairPresencaElementoC5(ac.c5?.elementos?.efeito || ac.c5?.elementos?.finalidade),
        descricao: extrairDescElementoC5(ac.c5?.elementos?.efeito || ac.c5?.elementos?.finalidade, 'Finalidade expressa')
    };
    const elDetalhamento = {
        presente: extrairPresencaElementoC5(ac.c5?.elementos?.detalhamento),
        descricao: extrairDescElementoC5(ac.c5?.elementos?.detalhamento, 'Detalhamento presente')
    };
    const contagemPresentes = [elAgente, elAcao, elMeio, elEfeito, elDetalhamento].filter(e => e.presente).length;

    resultado.analise_competencias = {
        c1: {
            diagnostico: String(ac.c1?.diagnostico || resultado.feedback_c1).trim(),
            aspectos_positivos: sanitizarLista(ac.c1?.aspectos_positivos),
            pontos_atencao: sanitizarLista(ac.c1?.pontos_atencao),
            orientacoes_praticas: String(ac.c1?.orientacoes_praticas || 'Revise atentamente ortografia, acentuação e pontuação antes da versão final.').trim()
        },
        c2: {
            aderencia_tema: ['Total', 'Parcial', 'Tangenciamento', 'Fuga'].includes(ac.c2?.aderencia_tema)
                ? ac.c2.aderencia_tema : 'Total',
            repertorio_sociocultural: String(ac.c2?.repertorio_sociocultural || 'Pertinente').trim(),
            desenvolvimento_genero: String(ac.c2?.desenvolvimento_genero || 'Dissertativo-argumentativo consistente').trim(),
            diagnostico: String(ac.c2?.diagnostico || resultado.feedback_c2).trim(),
            aspectos_positivos: sanitizarLista(ac.c2?.aspectos_positivos),
            pontos_atencao: sanitizarLista(ac.c2?.pontos_atencao),
            orientacoes_praticas: String(ac.c2?.orientacoes_praticas || 'Mobilize repertórios socioculturais legitimados e conecte-os explicitamente à tese.').trim()
        },
        c3: {
            clareza_tese: ['Explícita e bem definida', 'Pouco evidente', 'Indefinida'].includes(ac.c3?.clareza_tese)
                ? ac.c3.clareza_tese : 'Explícita e bem definida',
            qualidade_argumentos: String(ac.c3?.qualidade_argumentos || 'Consistentes e articulados').trim(),
            projeto_texto: String(ac.c3?.projeto_texto || 'Estratégico com progressão clara').trim(),
            diagnostico: String(ac.c3?.diagnostico || resultado.feedback_c3).trim(),
            aspectos_positivos: sanitizarLista(ac.c3?.aspectos_positivos),
            pontos_atencao: sanitizarLista(ac.c3?.pontos_atencao),
            orientacoes_praticas: String(ac.c3?.orientacoes_praticas || 'Evite argumentos genéricos; fundamente cada afirmação com justificativas concretas.').trim()
        },
        c4: {
            repertorio_coesivo: String(ac.c4?.repertorio_coesivo || 'Adequado').trim(),
            articulacao_paragrafos: String(ac.c4?.articulacao_paragrafos || 'Fluida com operadores interparágrafos').trim(),
            diagnostico: String(ac.c4?.diagnostico || resultado.feedback_c4).trim(),
            aspectos_positivos: sanitizarLista(ac.c4?.aspectos_positivos),
            pontos_atencao: sanitizarLista(ac.c4?.pontos_atencao),
            orientacoes_praticas: String(ac.c4?.orientacoes_praticas || 'Utilize conectivos diversificados no início de cada parágrafo de desenvolvimento e conclusão.').trim()
        },
        c5: {
            elementos: {
                agente: elAgente,
                acao: elAcao,
                meio_modo: elMeio,
                efeito: elEfeito,
                detalhamento: elDetalhamento
            },
            total_elementos_presentes: Math.min(5, Math.max(0, Number(ac.c5?.total_elementos_presentes ?? contagemPresentes))),
            direitos_humanos: String(ac.c5?.direitos_humanos || (ac.c5?.respeito_direitos_humanos === false ? 'Violação identificada' : 'Respeitados')).trim(),
            diagnostico: String(ac.c5?.diagnostico || resultado.feedback_c5).trim(),
            aspectos_positivos: sanitizarLista(ac.c5?.aspectos_positivos),
            pontos_atencao: sanitizarLista(ac.c5?.pontos_atencao),
            orientacoes_praticas: String(ac.c5?.orientacoes_praticas || 'Certifique-se de contemplar os 5 elementos obrigatórios: Agente, Ação, Meio/Modo, Efeito e Detalhamento.').trim()
        }
    };

    // Perfil de escrita pedagógico (8 eixos)
    const eixosPerfil = [
        'complexidade_textual', 'coesao', 'coerencia', 'diversidade_vocabular',
        'formalidade_registro', 'clareza', 'desenvolvimento_argumentativo', 'adequacao_tema'
    ];
    const pe = (dados.perfil_escrita && typeof dados.perfil_escrita === 'object') ? dados.perfil_escrita : {};
    const perfilSanitizado = {};

    const niveisPerfilValidos = ['Inicial', 'Em desenvolvimento', 'Bom', 'Avançado'];

    for (const eixo of eixosPerfil) {
        const item = pe[eixo] || {};
        let nivel = String(item.nivel || '').trim();
        if (!niveisPerfilValidos.includes(nivel)) {
            // Estima nível a partir da nota
            nivel = somaCalculada >= 800 ? 'Avançado' : somaCalculada >= 600 ? 'Bom' : somaCalculada >= 400 ? 'Em desenvolvimento' : 'Inicial';
        }
        const justificativa = String(item.justificativa || '').trim() || 'Avaliação pedagógica baseada no desempenho textual.';
        perfilSanitizado[eixo] = { nivel, justificativa };
    }
    resultado.perfil_escrita = perfilSanitizado;

    // Próximos passos / recomendações de melhoria
    resultado.recomendacoes_melhoria = sanitizarLista(dados.recomendacoes_melhoria, 5);
    if (resultado.recomendacoes_melhoria.length === 0) {
        resultado.recomendacoes_melhoria = [
            'Aprofundar o repertório sociocultural conectando dados e referências aos argumentos.',
            'Estruturar a proposta de intervenção garantindo agente, ação, meio, finalidade e detalhamento.',
            'Variar os conectivos utilizados no início e no interior dos parágrafos.'
        ];
    }

    resultado.pontos_positivos = sanitizarLista(dados.pontos_positivos, 4);
    resultado.pontos_melhoria = sanitizarLista(dados.pontos_melhoria, 4);
    resultado.resumo_geral = String(dados.resumo_geral || '').trim()
        || 'Continue praticando com dedicação para aprimorar cada vez mais sua escrita!';

    return resultado;
}

/**
 * Corrige uma redação usando o Gemini com diagnóstico aprofundado do ENEM.
 * @param {string} tema - Tema da redação
 * @param {string} texto - Texto da redação
 * @returns {Promise<object>} Objeto validado com notas, desvios C1, C2-C5, estatísticas e perfil
 */
async function corrigirRedacaoComIA(tema, texto) {
    if (!tema || !texto) {
        throw new Error('Tema e texto são obrigatórios para a correção.');
    }

    // Calcula estatísticas textuais determinísticas antecipadamente
    const stats = extrairEstatisticasTexto(texto);
    const prompt = construirPromptCorrecaoRedacao(tema, texto, stats);
    console.log(`[corrigirRedacaoComIA] Iniciando correção aprofundada via Gemini. Tema: "${tema.slice(0, 60)}..."`);

    const textoResposta = await chamarGemini(prompt, {
        generationConfig: { temperature: 0.1 }
    });

    const parsed = parsearCorrecaoRedacao(textoResposta);
    const correcaoValidada = validarCorrecaoRedacao(parsed, texto, stats);

    console.log(`[corrigirRedacaoComIA] Correção aprofundada concluída. Nota total: ${correcaoValidada.nota_total}/1000 | Desvios C1: ${correcaoValidada.erros_gramaticais.length}`);
    return correcaoValidada;
}

module.exports = {
    gerarQuestoes,
    hashEnunciado,
    chamarGemini,
    sanitizarMensagemErro,
    gerarOrientacaoEstudo,
    corrigirRedacaoComIA,
    validarCorrecaoRedacao,
    construirPromptCorrecaoRedacao,
    extrairEstatisticasTexto,
    validarOrientacaoIA,
    parsearRespostaOrientacao,
    construirPromptOrientacao,
    obterGeminiApiKey
};

