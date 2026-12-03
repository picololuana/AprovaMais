const db = require('../services/jsonDatabase');
const bcrypt = require('bcrypt');
const { gerarQuestoes, gerarOrientacaoEstudo, corrigirRedacaoComIA, sanitizarMensagemErro, obterGeminiApiKey } = require('../services/gerarQuestoes');
const {
    processarEvolucaoRedacoes,
    identificarDificuldadesRecorrentesRedacao,
    gerarRecomendacoesIntegradas
} = require('../services/evolucaoIntegrada');
const gamificacao = require('../services/gamificacao');

// ==========================================
// BUSCAR RECOMENDAÇÕES DINÂMICAS DO USUÁRIO
// Integrado ao Diagnóstico (Etapa 1 do Sistema Adaptativo)
// Conecta histórico de redações, questões e plano ativo
// ==========================================

async function buscarRecomendacoes(req, res) {
    try {
        const { usuario_id } = req.params;
        const idUsuario = Number(usuario_id);

        if (!idUsuario || isNaN(idUsuario)) {
            return res.status(400).json({
                sucesso: false,
                mensagem: 'ID de usuário inválido.'
            });
        }

        const [desempenho, redacoes, metas] = await Promise.all([
            calcularDesempenhoUsuario(idUsuario),
            db.getTable('redacoes'),
            db.getTable('metas')
        ]);

        const redacoesUsuario = redacoes.filter(r => Number(r.usuario_id) === idUsuario);
        const evolucaoRedacoes = processarEvolucaoRedacoes(redacoesUsuario);
        const dificuldadesRedacoes = identificarDificuldadesRecorrentesRedacao(evolucaoRedacoes.serie_temporal || []);

        const metasUsuario = metas.filter(m => Number(m.usuario_id) === idUsuario);
        const planoAtivo = metasUsuario.length > 0 ? metasUsuario[0] : null;

        const resultadoRecomendacoes = gerarRecomendacoesIntegradas(
            desempenho,
            dificuldadesRedacoes,
            planoAtivo
        );

        res.json({
            sucesso: true,
            total_questoes: desempenho.total_questoes,
            total_redacoes: evolucaoRedacoes.total_corrigidas,
            tem_dados_suficientes: resultadoRecomendacoes.tem_dados_suficientes,
            total_recomendacoes: resultadoRecomendacoes.total_recomendacoes,
            recomendacoes: resultadoRecomendacoes.recomendacoes,
            pontos_fortes: (desempenho.pontos_fortes || []).slice(0, 4).map(pf => ({
                assunto_id: pf.id,
                assunto_nome: pf.nome,
                disciplina_id: pf.disciplina_id,
                disciplina_nome: pf.disciplina_nome,
                aproveitamento: pf.percentual,
                percentual: pf.percentual,
                total_questoes: pf.total,
                acertos: pf.acertos,
                classificacao: pf.classificacao || 'Bom domínio'
            })),
            dificuldades_recorrentes_redacao: dificuldadesRedacoes,
            evolucao_redacoes: evolucaoRedacoes,
            resumo: {
                total_questoes_avaliadas: desempenho.total_questoes,
                aproveitamento_geral: desempenho.percentual,
                total_redacoes_corrigidas: evolucaoRedacoes.total_corrigidas,
                media_redacao: evolucaoRedacoes.media_geral,
                assunto_maior_dificuldade: desempenho.resumo_adaptativo?.assunto_maior_dificuldade || null
            }
        });

    } catch (erro) {
        console.error('ERRO AO BUSCAR RECOMENDACOES:', erro);

        res.status(500).json({
            sucesso: false,
            mensagem: 'Erro ao gerar recomendações dinâmicas integradas.'
        });
    }
}

// ==========================================
// CADASTRAR REDAÇÃO
// ==========================================

async function enviarRedacao(req, res) {
    try {
        const { usuario_id, tema, texto } = req.body;

        if (!usuario_id || !tema || !texto) {
            return res.status(400).json({
                sucesso: false,
                mensagem: 'Usuário, tema e texto são obrigatórios.'
            });
        }

        const usuarios = await db.getTable('usuarios');
        const usuarioExiste = usuarios.some(u => Number(u.id) === Number(usuario_id));
        
        if (!usuarioExiste) {
            return res.status(404).json({
                sucesso: false,
                mensagem: 'Usuário não encontrado.'
            });
        }

        const resultado = await db.insert('redacoes', {
            usuario_id: Number(usuario_id),
            tema: tema.trim(),
            texto: texto.trim(),
            nota: null,
            feedback: null,
            data_envio: new Date().toISOString()
        });

        // Gamificação — Concede XP e avança missões de redação enviada
        try {
            const refRed = `redacao_${resultado.insertId}_${usuario_id}`;
            await gamificacao.concederXp(Number(usuario_id), 'redacao_enviada', refRed, 50);
            await gamificacao.registrarProgressoAtividade(Number(usuario_id), 'redacoes_enviadas', 1, refRed);
        } catch (errGam) {
            console.error('[gamificacao] Erro não bloqueante em enviarRedacao:', errGam.message);
        }

        res.status(201).json({
            sucesso: true,
            mensagem: 'Redação enviada com sucesso!',
            redacao_id: resultado.insertId
        });

    } catch (erro) {
        console.error('ERRO AO ENVIAR REDACAO:', erro);

        res.status(500).json({
            sucesso: false,
            mensagem: 'Erro ao enviar redação.'
        });
    }
}

// ==========================================
// BUSCAR REDAÇÕES DO USUÁRIO
// ==========================================

async function buscarRedacoes(req, res) {
    try {
        const { usuario_id } = req.params;
        const redacoes = await db.getTable('redacoes');

        const redacoesUsuario = redacoes
            .filter(r => Number(r.usuario_id) === Number(usuario_id))
            .sort((a, b) => (b.data_envio || '').localeCompare(a.data_envio || ''));

        res.json({
            sucesso: true,
            redacoes: redacoesUsuario
        });

    } catch (erro) {
        console.error('ERRO AO BUSCAR REDACOES:', erro);

        res.status(500).json({
            sucesso: false,
            mensagem: 'Erro ao buscar redações.'
        });
    }
}

// ==========================================
// CORRIGIR REDAÇÃO COM IA (GEMINI)
// ==========================================

async function corrigirRedacao(req, res) {
    try {
        const { id } = req.params;
        const idRedacao = Number(id);

        if (!idRedacao || isNaN(idRedacao)) {
            return res.status(400).json({
                sucesso: false,
                mensagem: 'ID de redação inválido.'
            });
        }

        // Verifica configuração da chave Gemini
        const apiKey = obterGeminiApiKey();
        if (!apiKey || apiKey.trim() === '') {
            return res.status(503).json({
                sucesso: false,
                erro: 'CHAVE_NAO_CONFIGURADA',
                mensagem: 'A chave da API do Gemini (GEMINI_API_KEY) não está configurada no arquivo .env. Configure a chave para usar a correção com IA.'
            });
        }

        // Busca a redação
        const redacoes = await db.getTable('redacoes');
        const redacao = redacoes.find(r => Number(r.id) === idRedacao);

        if (!redacao) {
            return res.status(404).json({
                sucesso: false,
                mensagem: 'Redação não encontrada.'
            });
        }

        // Verifica se já foi corrigida recentemente (evita chamadas duplas a menos que solicitada reanálise explícita)
        const querReanalisar = req.body?.reanalisar === true || req.body?.forcar === true || req.query?.reanalisar === 'true';
        if (!querReanalisar && redacao.nota !== null && redacao.nota !== undefined && redacao.correcao_completa) {
            return res.json({
                sucesso: true,
                ja_corrigida: true,
                mensagem: 'Esta redação já foi corrigida com IA.',
                nota: redacao.nota,
                correcao: JSON.parse(redacao.correcao_completa)
            });
        }

        // Chama o Gemini para correção
        const correcao = await corrigirRedacaoComIA(redacao.tema, redacao.texto);

        // Persiste resultado no banco
        await db.updateWhere('redacoes', r => Number(r.id) === idRedacao, r => ({
            ...r,
            nota: correcao.nota_total,
            feedback: correcao.resumo_geral,
            correcao_completa: JSON.stringify(correcao),
            data_correcao: new Date().toISOString()
        }));

        res.json({
            sucesso: true,
            nota: correcao.nota_total,
            correcao
        });

    } catch (erro) {
        console.error('ERRO AO CORRIGIR REDACAO:', erro.message || erro);

        const msgSanitizada = sanitizarMensagemErro(erro.message || 'Erro ao corrigir redação.');
        let statusHttp = 500;
        let msgAmigavel = 'Erro ao processar a correção com IA. Tente novamente.';
        let codigoErro = 'ERRO_CORRECAO';

        if (erro.codigo === 'CHAVE_NAO_CONFIGURADA') {
            statusHttp = 503;
            codigoErro = 'CHAVE_NAO_CONFIGURADA';
            msgAmigavel = 'A chave da API do Gemini não está configurada no servidor.';
        } else if (erro.codigo === 'CHAVE_INVALIDA') {
            statusHttp = 503;
            codigoErro = 'CHAVE_INVALIDA';
            msgAmigavel = 'A chave da API do Gemini configurada é inválida.';
        } else if (msgSanitizada.includes('RESOURCE_EXHAUSTED') || msgSanitizada.includes('429')) {
            statusHttp = 429;
            codigoErro = 'LIMITE_REQUISICOES';
            msgAmigavel = 'Limite de requisições do Gemini atingido. Aguarde um momento e tente novamente.';
        }

        res.status(statusHttp).json({
            sucesso: false,
            erro: codigoErro,
            mensagem: msgAmigavel
        });
    }
}

// ==========================================
// CADASTRAR USUÁRIO
// ==========================================


async function cadastrar(req, res) {
    try {
        const { nome, email, senha, objetivo } = req.body;

        if (!nome || !email || !senha) {
            return res.status(400).json({
                sucesso: false,
                mensagem: 'Nome, e-mail e senha são obrigatórios.'
            });
        }

        const emailNormalizado = email.trim().toLowerCase();
        const usuarios = await db.getTable('usuarios');

        // Verificar se o e-mail já existe
        const usuarioExistente = usuarios.find(
            u => u.email && u.email.trim().toLowerCase() === emailNormalizado
        );

        if (usuarioExistente) {
            return res.status(400).json({
                sucesso: false,
                mensagem: 'Este e-mail já está cadastrado.'
            });
        }

        // Criptografar senha
        const senhaCriptografada = await bcrypt.hash(senha, 10);

        // Inserir usuário
        const resultado = await db.insert('usuarios', {
            nome: nome.trim(),
            email: email.trim(),
            senha: senhaCriptografada,
            tipo: 'estudante',
            objetivo: objetivo || 'ENEM',
            data_cadastro: new Date().toISOString()
        });

        res.status(201).json({
            sucesso: true,
            mensagem: 'Usuário cadastrado com sucesso!',
            usuario_id: resultado.insertId
        });

    } catch (erro) {
        console.error('ERRO AO CADASTRAR:', erro);

        res.status(500).json({
            sucesso: false,
            mensagem: 'Erro ao cadastrar usuário.'
        });
    }
}

// ==========================================
// LOGIN
// ==========================================

async function login(req, res) {
    try {
        const { email, senha } = req.body;

        if (!email || !senha) {
            return res.status(400).json({
                sucesso: false,
                mensagem: 'E-mail e senha são obrigatórios.'
            });
        }

        const emailNormalizado = email.trim().toLowerCase();
        const usuarios = await db.getTable('usuarios');

        // Buscar usuário
        const usuarioEncontrado = usuarios.find(
            u => u.email && u.email.trim().toLowerCase() === emailNormalizado
        );

        if (!usuarioEncontrado) {
            return res.status(401).json({
                sucesso: false,
                mensagem: 'E-mail ou senha inválidos.'
            });
        }

        // Comparar senha
        const senhaCorreta = await bcrypt.compare(
            senha,
            usuarioEncontrado.senha
        );

        if (!senhaCorreta) {
            return res.status(401).json({
                sucesso: false,
                mensagem: 'E-mail ou senha inválidos.'
            });
        }

        // Não enviar a senha para o frontend
        const usuario = { ...usuarioEncontrado };
        delete usuario.senha;

        res.json({
            sucesso: true,
            mensagem: 'Login realizado com sucesso!',
            usuario
        });

    } catch (erro) {
        console.error('ERRO AO FAZER LOGIN:', erro);

        res.status(500).json({
            sucesso: false,
            mensagem: 'Erro ao realizar login.'
        });
    }
}

// ==========================================
// LISTAR DISCIPLINAS
// ==========================================

async function listarDisciplinas(req, res) {
    try {
        const disciplinas = await db.getTable('disciplinas');

        // Ordenar por nome
        const ordenadas = [...disciplinas].sort((a, b) =>
            (a.nome || '').localeCompare(b.nome || '', 'pt-BR')
        );

        res.json({
            sucesso: true,
            disciplinas: ordenadas
        });
    } catch (erro) {
        console.error('ERRO AO BUSCAR DISCIPLINAS:', erro);

        res.status(500).json({
            sucesso: false,
            mensagem: 'Erro ao buscar disciplinas.'
        });
    }
}

// ==========================================
// LISTAR ASSUNTOS (topo da hierarquia por disciplina)
// Retorna apenas assuntos de topo: area_id === null ou area_id === undefined
// Inclui flag `tem_sub_assuntos` para o frontend decidir o próximo passo
// ==========================================

async function listarAssuntos(req, res) {
    try {
        const { disciplina_id } = req.params;
        const idNum = Number(disciplina_id);

        if (!idNum || isNaN(idNum)) {
            return res.status(400).json({
                sucesso: false,
                mensagem: 'ID de disciplina inválido.'
            });
        }

        const assuntos = await db.getTable('assuntos');

        // Somente itens de topo: sem area_id (undefined, null ou vazio)
        const topoItems = assuntos
            .filter(a =>
                Number(a.disciplina_id) === idNum &&
                (a.area_id === undefined || a.area_id === null || a.area_id === '')
            )
            .sort((a, b) => (a.nome || '').localeCompare(b.nome || '', 'pt-BR'));

        // Adiciona flag indicando se existem sub-assuntos para cada item e se é uma área
        const comFlag = topoItems.map(a => ({
            ...a,
            eh_area: a.area_id === null,
            tem_sub_assuntos: assuntos.some(s =>
                s.area_id !== undefined &&
                s.area_id !== null &&
                s.area_id !== '' &&
                Number(s.area_id) === Number(a.id)
            )
        }));

        res.json({
            sucesso: true,
            assuntos: comFlag
        });

    } catch (erro) {
        console.error('ERRO AO BUSCAR ASSUNTOS:', erro);

        res.status(500).json({
            sucesso: false,
            mensagem: 'Erro ao buscar assuntos.'
        });
    }
}

// ==========================================
// LISTAR SUB-ASSUNTOS (por area_id)
// ==========================================

async function listarSubAssuntos(req, res) {
    try {
        const { area_id } = req.params;
        const idAreaNum = Number(area_id);

        if (!idAreaNum || isNaN(idAreaNum)) {
            return res.status(400).json({
                sucesso: false,
                mensagem: 'ID de área inválido.'
            });
        }

        const assuntos = await db.getTable('assuntos');

        const subAssuntos = assuntos
            .filter(a =>
                a.area_id !== undefined &&
                a.area_id !== null &&
                a.area_id !== '' &&
                Number(a.area_id) === idAreaNum
            )
            .sort((a, b) => (a.nome || '').localeCompare(b.nome || '', 'pt-BR'));

        res.json({
            sucesso: true,
            sub_assuntos: subAssuntos
        });

    } catch (erro) {
        console.error('ERRO AO BUSCAR SUB-ASSUNTOS:', erro);

        res.status(500).json({
            sucesso: false,
            mensagem: 'Erro ao buscar sub-assuntos.'
        });
    }
}

// Função auxiliar para sanitizar erros e prevenir vazamento de credenciais
function sanitizarErro(msg) {
    const key = process.env.GEMINI_API_KEY;
    let s = String(msg || '');
    if (key && key.trim()) {
        s = s.replaceAll(key, '***');
    }
    return s.replace(/AIza[0-9A-Za-z-_]{35}/g, '***');
}

// Regras centralizadas de adaptação por desempenho (sem números mágicos)
const LIMITES_ADAPTATIVOS = {
    MIN_RESPOSTAS_CONFIABILIDADE: 3,
    LIMITE_REFORCO: 40,        // < 40%
    LIMITE_DESENV_INICIAL: 60, // 40% a 59%
    LIMITE_DESENVOLVIMENTO: 80 // 60% a 79% (>= 80% é domínio)
};

function determinarNivelAdaptativo(totalRespostas, percentual) {
    if (totalRespostas < LIMITES_ADAPTATIVOS.MIN_RESPOSTAS_CONFIABILIDADE) {
        return {
            nivel: 'inicial',
            rotulo: 'Início adaptativo',
            mensagem: 'Início da prática adaptativa. Vamos começar com questões de reforço.',
            prioridades: ['facil', 'medio', 'dificil']
        };
    }

    if (percentual < LIMITES_ADAPTATIVOS.LIMITE_REFORCO) {
        return {
            nivel: 'reforco',
            rotulo: 'Reforço',
            mensagem: 'Você apresentou dificuldade neste assunto. Vamos começar com questões de reforço.',
            prioridades: ['facil', 'medio', 'dificil']
        };
    }

    if (percentual < LIMITES_ADAPTATIVOS.LIMITE_DESENV_INICIAL) {
        return {
            nivel: 'desenvolvimento_inicial',
            rotulo: 'Evoluindo',
            mensagem: 'Você está evoluindo. Vamos combinar questões fáceis e médias.',
            prioridades: ['facil', 'medio', 'dificil']
        };
    }

    if (percentual < LIMITES_ADAPTATIVOS.LIMITE_DESENVOLVIMENTO) {
        return {
            nivel: 'desenvolvimento',
            rotulo: 'Bom desempenho',
            mensagem: 'Seu desempenho está bom. Vamos aumentar gradualmente o desafio.',
            prioridades: ['medio', 'dificil', 'facil']
        };
    }

    return {
        nivel: 'dominio',
        rotulo: 'Domínio',
        mensagem: 'Excelente desempenho! Vamos praticar questões com maior nível de desafio.',
        prioridades: ['dificil', 'medio', 'facil']
    };
}

// Calcula desempenho do aluno no assunto específico utilizando a mesma fonte de verdade
async function calcularDesempenhoAssuntoUsuario(usuarioId, assuntoId) {
    if (!usuarioId) {
        return { total: 0, acertos: 0, erros: 0, percentual: 0 };
    }

    const [respostas, questoes] = await Promise.all([
        db.getTable('respostas'),
        db.getTable('questoes')
    ]);

    const mapaQuestoesAssunto = new Set(
        questoes
            .filter(q => Number(q.assunto_id) === Number(assuntoId))
            .map(q => Number(q.id))
    );

    const respostasUsuario = respostas.filter(r =>
        Number(r.usuario_id) === Number(usuarioId) &&
        mapaQuestoesAssunto.has(Number(r.questao_id))
    );

    const total = respostasUsuario.length;
    const acertos = respostasUsuario.filter(r =>
        r.acertou === true || r.acertou === 1 || r.acertou === 'true'
    ).length;
    const erros = total - acertos;
    const percentual = total > 0 ? Math.round((acertos / total) * 100) : 0;

    return { total, acertos, erros, percentual };
}

// ==========================================
// LISTAR QUESTÕES (com suporte ao Modo Adaptativo por Desempenho)
// ==========================================

async function listarQuestoes(req, res) {
    try {
        const { assunto_id } = req.params;
        const idAssuntoNum = Number(assunto_id);

        if (!idAssuntoNum || isNaN(idAssuntoNum)) {
            return res.status(400).json({
                sucesso: false,
                mensagem: 'ID de assunto inválido.'
            });
        }

        const assuntos = await db.getTable('assuntos');
        const assuntoEncontrado = assuntos.find(a => Number(a.id) === idAssuntoNum);

        if (!assuntoEncontrado) {
            return res.status(404).json({
                sucesso: false,
                mensagem: 'Assunto não encontrado.'
            });
        }

        // Parâmetros de paginação e modo adaptativo
        const limiteParam = req.query.limite !== undefined ? parseInt(req.query.limite, 10) : 10;
        const limiteEfetivo = !isNaN(limiteParam) && limiteParam > 0 ? limiteParam : 10;
        const offsetParam = req.query.offset !== undefined ? parseInt(req.query.offset, 10) : 0;
        const modoAdaptativo = req.query.adaptativo === 'true' || req.query.adaptativo === true;
        const usuarioIdParam = req.query.usuario_id ? parseInt(req.query.usuario_id, 10) : null;

        // IDs já exibidos na sessão do estudante (enviados pelo frontend)
        let idsExibidosFrontend = new Set();
        if (req.query.ids_exibidos) {
            String(req.query.ids_exibidos).split(',').forEach(id => {
                const n = parseInt(id, 10);
                if (!isNaN(n)) idsExibidosFrontend.add(n);
            });
        }

        const todasQuestoes = await db.getTable('questoes');

        // Filtra pelo assunto e ordena por ID
        let doAssunto = todasQuestoes
            .filter(q => Number(q.assunto_id) === idAssuntoNum)
            .sort((a, b) => Number(a.id) - Number(b.id));

        // 1. Filtrar questões ainda não exibidas nesta sessão
        let naoExibidas = idsExibidosFrontend.size > 0
            ? doAssunto.filter(q => !idsExibidosFrontend.has(Number(q.id)))
            : doAssunto.slice(offsetParam);

        let paginadas = [];
        let infoNivel = null;
        let desempenhoAssunto = null;

        if (modoAdaptativo) {
            // FLUXO ADAPTATIVO: Seleção determinística baseada no desempenho real do estudante
            desempenhoAssunto = await calcularDesempenhoAssuntoUsuario(usuarioIdParam, idAssuntoNum);
            infoNivel = determinarNivelAdaptativo(desempenhoAssunto.total, desempenhoAssunto.percentual);

            // Agrupa questões não exibidas por dificuldade
            const faceis = naoExibidas.filter(q => q.dificuldade === 'facil');
            const medias = naoExibidas.filter(q => q.dificuldade === 'medio');
            const dificeis = naoExibidas.filter(q => q.dificuldade === 'dificil');
            const outras = naoExibidas.filter(q => !['facil', 'medio', 'dificil'].includes(q.dificuldade));

            let ordenadasAdaptativas = [];

            if (infoNivel.nivel === 'reforco' || infoNivel.nivel === 'inicial') {
                // Menos de 40% ou < 3 questões: priorizar questões fáceis, fallback com médias e difíceis
                ordenadasAdaptativas = [...faceis, ...medias, ...dificeis, ...outras];
            } else if (infoNivel.nivel === 'desenvolvimento_inicial') {
                // 40% até 59%: equilibrar fáceis e médias, fallback com difíceis
                const mistas = [];
                const maxMistas = Math.max(faceis.length, medias.length);
                for (let i = 0; i < maxMistas; i++) {
                    if (i < faceis.length) mistas.push(faceis[i]);
                    if (i < medias.length) mistas.push(medias[i]);
                }
                ordenadasAdaptativas = [...mistas, ...dificeis, ...outras];
            } else if (infoNivel.nivel === 'desenvolvimento') {
                // 60% até 79%: priorizar médias e permitir algumas difíceis (~2 médias para 1 difícil)
                const devLista = [];
                let idxMed = 0;
                let idxDif = 0;
                while (idxMed < medias.length || idxDif < dificeis.length) {
                    if (idxMed < medias.length) devLista.push(medias[idxMed++]);
                    if (idxMed < medias.length) devLista.push(medias[idxMed++]);
                    if (idxDif < dificeis.length) devLista.push(dificeis[idxDif++]);
                }
                ordenadasAdaptativas = [...devLista, ...faceis, ...outras];
            } else {
                // 80% ou mais (domínio): priorizar médias e difíceis, com maior presença de difíceis
                const domLista = [];
                let idxDif = 0;
                let idxMed = 0;
                while (idxDif < dificeis.length || idxMed < medias.length) {
                    if (idxDif < dificeis.length) domLista.push(dificeis[idxDif++]);
                    if (idxMed < medias.length) domLista.push(medias[idxMed++]);
                }
                ordenadasAdaptativas = [...domLista, ...faceis, ...outras];
            }

            paginadas = ordenadasAdaptativas.slice(0, limiteEfetivo);

        } else {
            // FLUXO NORMAL MANUAL: Mantém a ordem sequencial padrão
            paginadas = naoExibidas.slice(0, limiteEfetivo);
        }

        // Omite resposta_correta do payload enviado ao frontend
        const questoesSemResposta = paginadas.map(q => ({
            id: q.id,
            assunto_id: q.assunto_id,
            enunciado: q.enunciado,
            alternativa_a: q.alternativa_a,
            alternativa_b: q.alternativa_b,
            alternativa_c: q.alternativa_c,
            alternativa_d: q.alternativa_d,
            alternativa_e: q.alternativa_e,
            dificuldade: q.dificuldade,
            vestibular: q.vestibular,
            ano: q.ano,
            explicacao: q.explicacao,
            gerada_por_ia: q.gerada_por_ia || false
        }));

        const totalDisponiveis = naoExibidas.length;
        const proximoOffset = offsetParam + paginadas.length;
        const temMais = totalDisponiveis > paginadas.length;

        const respostaJson = {
            sucesso: true,
            questoes: questoesSemResposta,
            modo_adaptativo: modoAdaptativo,
            paginacao: {
                total: totalDisponiveis,
                offset: offsetParam,
                limite: limiteEfetivo,
                retornadas: questoesSemResposta.length,
                proximo_offset: proximoOffset,
                tem_mais: temMais
            }
        };

        if (modoAdaptativo && infoNivel) {
            respostaJson.nivel_adaptativo = infoNivel.nivel;
            respostaJson.rotulo_adaptativo = infoNivel.rotulo;
            respostaJson.mensagem_adaptativa = infoNivel.mensagem;
            respostaJson.dificuldade_priorizada = infoNivel.prioridades[0];
            respostaJson.desempenho_assunto = desempenhoAssunto;
        }

        return res.json(respostaJson);

    } catch (erro) {
        console.error('ERRO AO BUSCAR QUESTÕES:', erro);
        res.status(500).json({
            sucesso: false,
            mensagem: 'Erro ao buscar questões.'
        });
    }
}

// ==========================================
// REGISTRAR RESPOSTA
// ==========================================

async function registrarResposta(req, res) {
    try {
        const {
            usuario_id,
            questao_id,
            resposta_escolhida,
            tempo_resposta
        } = req.body;

        if (!usuario_id || !questao_id || !resposta_escolhida) {
            return res.status(400).json({
                sucesso: false,
                mensagem: 'Dados da resposta incompletos.'
            });
        }

        const questoes = await db.getTable('questoes');
        const questao = questoes.find(q => Number(q.id) === Number(questao_id));

        if (!questao) {
            return res.status(404).json({
                sucesso: false,
                mensagem: 'Questão não encontrada.'
            });
        }

        const usuarios = await db.getTable('usuarios');
        const usuario = usuarios.find(u => Number(u.id) === Number(usuario_id));

        if (!usuario) {
            return res.status(404).json({
                sucesso: false,
                mensagem: 'Usuário não encontrado.'
            });
        }

        const respostaCorreta = questao.resposta_correta || '';
        const acertou =
            resposta_escolhida.trim().toUpperCase() === respostaCorreta.trim().toUpperCase();

        await db.insert('respostas', {
            usuario_id: Number(usuario_id),
            questao_id: Number(questao_id),
            resposta_escolhida: resposta_escolhida.trim().toUpperCase(),
            acertou: acertou,
            tempo_resposta: tempo_resposta !== undefined && tempo_resposta !== null ? Number(tempo_resposta) : null,
            data_resposta: new Date().toISOString()
        });

        // ==========================================
        // GAMIFICAÇÃO & MISSÕES — ATUALIZAÇÃO SEGURA
        // ==========================================
        try {
            const hojeSP = gamificacao.dataHojeSP();
            const refResp = `resp_${usuario_id}_${questao_id}_${hojeSP}`;
            await gamificacao.concederXp(Number(usuario_id), 'questao_respondida', refResp, 10);
            await gamificacao.registrarProgressoAtividade(Number(usuario_id), 'questoes_respondidas', 1, refResp);

            if (acertou) {
                const refAcerto = `acerto_${usuario_id}_${questao_id}_${hojeSP}`;
                await gamificacao.concederXp(Number(usuario_id), 'questao_acertada', refAcerto, 5);
                await gamificacao.registrarProgressoAtividade(Number(usuario_id), 'questoes_acertadas', 1, refAcerto);
            }
        } catch (errGamificacao) {
            console.error('[gamificacao] Erro não bloqueante ao atualizar missões/XP em registrarResposta:', errGamificacao.message);
        }

        res.json({
            sucesso: true,
            acertou
        });

    } catch (erro) {
        console.error('ERRO AO REGISTRAR RESPOSTA:', erro);

        res.status(500).json({
            sucesso: false,
            mensagem: 'Erro ao registrar resposta.'
        });
    }
}

// ==========================================
// BUSCAR DESEMPENHO E DIAGNÓSTICO DO USUÁRIO
// ==========================================

// ==========================================
// CÁLCULO CENTRAL DE DESEMPENHO DO USUÁRIO
// Fonte única de verdade para Diagnóstico e Recomendações
// ==========================================

async function calcularDesempenhoUsuario(idUsuario) {
    const id = Number(idUsuario);

    const [respostas, questoes, assuntos, disciplinas] = await Promise.all([
        db.getTable('respostas'),
        db.getTable('questoes'),
        db.getTable('assuntos'),
        db.getTable('disciplinas')
    ]);

    // Filtra respostas reais pertencentes ao estudante
    const respostasUsuario = respostas.filter(
        r => Number(r.usuario_id) === id
    );

    const totalGeral = respostasUsuario.length;
    const acertosGeral = respostasUsuario.filter(
        r => r.acertou === true || r.acertou === 1 || r.acertou === 'true'
    ).length;
    const errosGeral = totalGeral - acertosGeral;
    const percentualGeral = totalGeral > 0
        ? Math.round((acertosGeral / totalGeral) * 100)
        : 0;

    // Mapas para resolução rápida O(1)
    const mapQuestoes = new Map(questoes.map(q => [Number(q.id), q]));
    const mapAssuntos = new Map(assuntos.map(a => [Number(a.id), a]));
    const mapDisciplinas = new Map(disciplinas.map(d => [Number(d.id), d]));

    // Agrupamento por assunto e por disciplina
    const statsPorAssunto = new Map();
    const statsPorDisciplina = new Map();

    for (const resp of respostasUsuario) {
        const questao = mapQuestoes.get(Number(resp.questao_id));
        if (!questao) continue;

        const assunto = mapAssuntos.get(Number(questao.assunto_id));
        const assuntoId = assunto ? Number(assunto.id) : 0;
        const assuntoNome = assunto ? assunto.nome : 'Outros';

        const disciplinaId = assunto ? Number(assunto.disciplina_id) : 0;
        const disciplina = mapDisciplinas.get(disciplinaId);
        const disciplinaNome = disciplina ? disciplina.nome : 'Geral';

        const acertou = Boolean(resp.acertou === true || resp.acertou === 1 || resp.acertou === 'true');
        const tempo = typeof resp.tempo_resposta === 'number' && !isNaN(resp.tempo_resposta)
            ? resp.tempo_resposta
            : null;

        // Agrupa por Assunto
        if (!statsPorAssunto.has(assuntoId)) {
            statsPorAssunto.set(assuntoId, {
                id: assuntoId,
                nome: assuntoNome,
                disciplina_id: disciplinaId,
                disciplina_nome: disciplinaNome,
                total: 0,
                acertos: 0,
                erros: 0,
                tempos: []
            });
        }
        const sAssunto = statsPorAssunto.get(assuntoId);
        sAssunto.total++;
        if (acertou) sAssunto.acertos++;
        else sAssunto.erros++;
        if (tempo !== null) sAssunto.tempos.push(tempo);

        // Agrupa por Disciplina
        if (!statsPorDisciplina.has(disciplinaId)) {
            statsPorDisciplina.set(disciplinaId, {
                id: disciplinaId,
                nome: disciplinaNome,
                total: 0,
                acertos: 0,
                erros: 0,
                tempos: []
            });
        }
        const sDisc = statsPorDisciplina.get(disciplinaId);
        sDisc.total++;
        if (acertou) sDisc.acertos++;
        else sDisc.erros++;
        if (tempo !== null) sDisc.tempos.push(tempo);
    }

    // Função de classificação baseada em quantidade mínima e percentual
    function classificarDesempenho(total, percentual) {
        let confiabilidade = 'consolidado';
        let rotuloConfiabilidade = 'Diagnóstico consolidado';

        if (total < 3) {
            confiabilidade = 'insuficiente';
            rotuloConfiabilidade = 'Dados insuficientes';
        } else if (total <= 4) {
            confiabilidade = 'inicial';
            rotuloConfiabilidade = 'Primeiros indícios';
        }

        let classificacao = '';
        let nivel = ''; // critico, reforco, desenvolvimento, dominio

        if (percentual < 40) {
            classificacao = 'Ponto crítico';
            nivel = 'critico';
        } else if (percentual < 60) {
            classificacao = 'Precisa de reforço';
            nivel = 'reforco';
        } else if (percentual < 80) {
            classificacao = 'Em desenvolvimento';
            nivel = 'desenvolvimento';
        } else {
            classificacao = 'Bom domínio';
            nivel = 'dominio';
        }

        return { classificacao, nivel, confiabilidade, rotuloConfiabilidade };
    }

    // Monta lista de assuntos calculada
    const listaAssuntos = Array.from(statsPorAssunto.values()).map(s => {
        const perc = s.total > 0 ? Math.round((s.acertos / s.total) * 100) : 0;
        const { classificacao, nivel, confiabilidade, rotuloConfiabilidade } = classificarDesempenho(s.total, perc);
        const tempoMedio = s.tempos.length > 0
            ? Math.round(s.tempos.reduce((a, b) => a + b, 0) / s.tempos.length)
            : null;

        return {
            id: s.id,
            nome: s.nome,
            disciplina_id: s.disciplina_id,
            disciplina_nome: s.disciplina_nome,
            total: s.total,
            acertos: s.acertos,
            erros: s.erros,
            percentual: perc,
            tempo_medio: tempoMedio,
            classificacao,
            nivel,
            confiabilidade,
            rotulo_confiabilidade: rotuloConfiabilidade
        };
    }).sort((a, b) => {
        if (a.disciplina_nome !== b.disciplina_nome) {
            return a.disciplina_nome.localeCompare(b.disciplina_nome, 'pt-BR');
        }
        return a.nome.localeCompare(b.nome, 'pt-BR');
    });

    // Monta lista de disciplinas com os assuntos correspondentes
    const listaDisciplinas = Array.from(statsPorDisciplina.values()).map(d => {
        const perc = d.total > 0 ? Math.round((d.acertos / d.total) * 100) : 0;
        const { classificacao, nivel, confiabilidade, rotuloConfiabilidade } = classificarDesempenho(d.total, perc);
        const tempoMedio = d.tempos.length > 0
            ? Math.round(d.tempos.reduce((a, b) => a + b, 0) / d.tempos.length)
            : null;

        const assuntosDaDisciplina = listaAssuntos.filter(a => a.disciplina_id === d.id);

        return {
            id: d.id,
            nome: d.nome,
            total: d.total,
            acertos: d.acertos,
            erros: d.erros,
            percentual: perc,
            tempo_medio: tempoMedio,
            classificacao,
            nivel,
            confiabilidade,
            rotulo_confiabilidade: rotuloConfiabilidade,
            assuntos: assuntosDaDisciplina
        };
    }).sort((a, b) => b.total - a.total);

    // Pontos fortes: assuntos com confiabilidade != 'insuficiente' e percentual >= 70%
    const pontosFortes = listaAssuntos
        .filter(a => a.confiabilidade !== 'insuficiente' && a.percentual >= 70)
        .sort((a, b) => b.percentual - a.percentual || b.total - a.total);

    // Pontos de atenção: assuntos com confiabilidade != 'insuficiente' e percentual < 60%
    const pontosAtencao = listaAssuntos
        .filter(a => a.confiabilidade !== 'insuficiente' && a.percentual < 60)
        .sort((a, b) => a.percentual - b.percentual || b.total - a.total);

    // Em desenvolvimento (60% a 69%)
    const emDesenvolvimento = listaAssuntos
        .filter(a => a.confiabilidade !== 'insuficiente' && a.percentual >= 60 && a.percentual < 70)
        .sort((a, b) => a.percentual - b.percentual);

    // Assuntos com dados insuficientes (< 3 questões)
    const dadosInsuficientes = listaAssuntos
        .filter(a => a.confiabilidade === 'insuficiente');

    // Resumo adaptativo para preparar as próximas etapas
    const assuntoMaiorDificuldade = pontosAtencao.length > 0 ? pontosAtencao[0] : null;
    const disciplinasAvaliadas = listaDisciplinas.filter(d => d.total >= 3);
    const disciplinaMenorDesempenho = disciplinasAvaliadas.length > 0
        ? [...disciplinasAvaliadas].sort((a, b) => a.percentual - b.percentual)[0]
        : null;

    const temDadosSuficientes = totalGeral >= 3;

    return {
        total_questoes: totalGeral,
        acertos: acertosGeral,
        erros: errosGeral,
        percentual: percentualGeral,
        tem_dados_suficientes: temDadosSuficientes,
        assuntos: listaAssuntos,
        disciplinas: listaDisciplinas,
        pontos_fortes: pontosFortes,
        pontos_atencao: pontosAtencao,
        em_desenvolvimento: emDesenvolvimento,
        dados_insuficientes: dadosInsuficientes,
        resumo_adaptativo: {
            assunto_maior_dificuldade: assuntoMaiorDificuldade ? {
                id: assuntoMaiorDificuldade.id,
                nome: assuntoMaiorDificuldade.nome,
                disciplina: assuntoMaiorDificuldade.disciplina_nome,
                percentual: assuntoMaiorDificuldade.percentual
            } : null,
            disciplina_menor_desempenho: disciplinaMenorDesempenho ? {
                id: disciplinaMenorDesempenho.id,
                nome: disciplinaMenorDesempenho.nome,
                percentual: disciplinaMenorDesempenho.percentual
            } : null,
            total_assuntos_avaliados: listaAssuntos.length,
            total_pontos_fortes: pontosFortes.length,
            total_pontos_atencao: pontosAtencao.length
        }
    };
}

// ==========================================
// GERADOR DINÂMICO DE RECOMENDAÇÕES (SISTEMA ADAPTATIVO)
// Converte os pontos de atenção do diagnóstico em recomendações pedagógicas
// ==========================================

function gerarRecomendacoesDinamicas(desempenho) {
    if (!desempenho || !desempenho.tem_dados_suficientes || desempenho.total_questoes < 3) {
        return {
            tem_dados_suficientes: false,
            tem_pontos_atencao: false,
            mensagem_estado: 'Continue respondendo questões para que o Aprova+ consiga identificar os assuntos que precisam de mais atenção.',
            total_recomendacoes: 0,
            recomendacoes: [],
            pontos_fortes: []
        };
    }

    const pontosAtencao = desempenho.pontos_atencao || [];

    const pontosFortesFormatados = (desempenho.pontos_fortes || []).slice(0, 4).map(pf => ({
        assunto_id: pf.id,
        assunto_nome: pf.nome,
        disciplina_id: pf.disciplina_id,
        disciplina_nome: pf.disciplina_nome,
        aproveitamento: pf.percentual,
        percentual: pf.percentual,
        total_questoes: pf.total,
        acertos: pf.acertos,
        classificacao: pf.classificacao || 'Bom domínio'
    }));

    if (pontosAtencao.length === 0) {
        return {
            tem_dados_suficientes: true,
            tem_pontos_atencao: false,
            mensagem_estado: 'Até o momento, nenhum ponto crítico foi identificado.',
            total_recomendacoes: 0,
            recomendacoes: [],
            pontos_fortes: pontosFortesFormatados
        };
    }

    // No máximo 3 recomendações principais, priorizando menor aproveitamento
    const selecionados = pontosAtencao.slice(0, 3);

    const recomendacoes = selecionados.map((item, index) => {
        const ehCritico = item.percentual < 40;
        const prioridade = ehCritico ? 'Alta' : 'Média';
        const nivel = item.nivel || (ehCritico ? 'critico' : 'reforco');
        const classificacao = item.classificacao || (ehCritico ? 'Ponto crítico' : 'Precisa de reforço');

        let textoRecomendacao = '';
        let motivo = '';

        if (ehCritico) {
            motivo = 'Seu desempenho neste assunto está abaixo de 40%. Recomendamos reforçar este conteúdo.';
            textoRecomendacao = `Seu desempenho em ${item.nome} está em ${item.percentual}%, com ${item.erros} erro(s) em ${item.total} questões. Recomendamos revisar os conceitos de ${item.disciplina_nome} e praticar mais questões desse assunto.`;
        } else {
            motivo = `Seu aproveitamento neste assunto está em ${item.percentual}%. É importante reforçar este conteúdo.`;
            textoRecomendacao = `${item.nome} apresenta ${item.percentual}% de aproveitamento (${item.acertos} acerto(s) e ${item.erros} erro(s) em ${item.total} questões). Esse conteúdo de ${item.disciplina_nome} merece atenção e reforço prático.`;
        }

        return {
            id: item.id || (index + 1),
            assunto_id: item.id,
            assunto_nome: item.nome,
            disciplina_id: item.disciplina_id,
            disciplina_nome: item.disciplina_nome,
            aproveitamento: item.percentual,
            percentual: item.percentual,
            total_questoes: item.total,
            acertos: item.acertos,
            erros: item.erros,
            prioridade,
            nivel,
            classificacao,
            confiabilidade: item.confiabilidade,
            motivo,
            recomendacao: textoRecomendacao,
            data_geracao: new Date().toISOString()
        };
    });

    return {
        tem_dados_suficientes: true,
        tem_pontos_atencao: true,
        mensagem_estado: null,
        total_recomendacoes: recomendacoes.length,
        recomendacoes,
        pontos_fortes: pontosFortesFormatados
    };
}

async function buscarDesempenho(req, res) {
    try {
        const { usuario_id } = req.params;
        const idUsuario = Number(usuario_id);

        if (!idUsuario || isNaN(idUsuario)) {
            return res.status(400).json({
                sucesso: false,
                mensagem: 'ID de usuário inválido.'
            });
        }

        const [desempenho, redacoes] = await Promise.all([
            calcularDesempenhoUsuario(idUsuario),
            db.getTable('redacoes')
        ]);

        if (req.query.com_evolucao === 'true' || req.query.periodo) {
            desempenho.evolucao = await calcularEvolucaoUsuario(idUsuario, req.query.periodo || 'tudo');
        }

        // Anexa evolução e dificuldades recorrentes de redações
        const redacoesUsuario = redacoes.filter(r => Number(r.usuario_id) === idUsuario);
        const evolucaoRedacoes = processarEvolucaoRedacoes(redacoesUsuario);
        const dificuldadesRedacoes = identificarDificuldadesRecorrentesRedacao(evolucaoRedacoes.serie_temporal || []);

        desempenho.evolucao_redacoes = evolucaoRedacoes;
        desempenho.dificuldades_recorrentes_redacao = dificuldadesRedacoes;

        res.json({
            sucesso: true,
            desempenho
        });

    } catch (erro) {
        console.error('ERRO AO BUSCAR DESEMPENHO:', erro);

        res.status(500).json({
            sucesso: false,
            mensagem: 'Erro ao buscar desempenho.'
        });
    }
}

// ==========================================
// BUSCAR EVOLUÇÃO ESPECÍFICA DAS REDAÇÕES
// ==========================================

async function buscarEvolucaoRedacoes(req, res) {
    try {
        const { usuario_id } = req.params;
        const idUsuario = Number(usuario_id);

        if (!idUsuario || isNaN(idUsuario)) {
            return res.status(400).json({
                sucesso: false,
                mensagem: 'ID de usuário inválido.'
            });
        }

        const redacoes = await db.getTable('redacoes');
        const redacoesUsuario = redacoes.filter(r => Number(r.usuario_id) === idUsuario);
        const evolucao = processarEvolucaoRedacoes(redacoesUsuario);
        const dificuldades = identificarDificuldadesRecorrentesRedacao(evolucao.serie_temporal || []);

        res.json({
            sucesso: true,
            evolucao,
            dificuldades_recorrentes: dificuldades
        });

    } catch (erro) {
        console.error('ERRO AO BUSCAR EVOLUÇÃO DE REDAÇÕES:', erro);

        res.status(500).json({
            sucesso: false,
            mensagem: 'Erro ao processar evolução das redações.'
        });
    }
}

// ==========================================
// CÁLCULO DE EVOLUÇÃO DO DESEMPENHO DO USUÁRIO
// Processa historicamente a trajetória real do estudante por período
// ==========================================

async function calcularEvolucaoUsuario(idUsuario, periodo = 'tudo') {
    const id = Number(idUsuario);

    const [respostas, questoes, assuntos, disciplinas] = await Promise.all([
        db.getTable('respostas'),
        db.getTable('questoes'),
        db.getTable('assuntos'),
        db.getTable('disciplinas')
    ]);

    const respostasUsuario = respostas.filter(
        r => Number(r.usuario_id) === id
    );

    const periodosValidos = ['7d', '30d', 'tudo'];
    const periodoEfetivo = periodosValidos.includes(periodo) ? periodo : 'tudo';

    if (respostasUsuario.length === 0) {
        return {
            usuario_id: id,
            periodo: periodoEfetivo,
            criterio_agrupamento: 'Agrupamento diário por data de realização das questões.',
            tem_dados: false,
            tem_dados_suficientes: false,
            mensagem_insuficiente: 'Você ainda não respondeu nenhuma questão.',
            resumo_periodo: {
                total_questoes: 0,
                acertos: 0,
                erros: 0,
                percentual: 0,
                tempo_medio: null
            },
            serie_temporal: [],
            comparacao_geral: null,
            disciplinas: [],
            assuntos: [],
            destaques: {
                melhoraram: [],
                precisam_atencao: [],
                estaveis: [],
                dados_insuficientes: []
            }
        };
    }

    const agora = new Date();
    let dataCorte = null;
    if (periodoEfetivo === '7d') {
        dataCorte = new Date(agora.getTime() - 7 * 24 * 60 * 60 * 1000);
    } else if (periodoEfetivo === '30d') {
        dataCorte = new Date(agora.getTime() - 30 * 24 * 60 * 60 * 1000);
    }

    // Filtra e valida respostas com data
    const respostasValidas = [];
    let respostasSemData = 0;

    for (const r of respostasUsuario) {
        if (!r.data_resposta) {
            respostasSemData++;
            continue;
        }
        const dataObj = new Date(r.data_resposta);
        if (isNaN(dataObj.getTime())) {
            respostasSemData++;
            continue;
        }
        if (dataCorte && dataObj < dataCorte) {
            continue;
        }

        respostasValidas.push({
            ...r,
            dataObj,
            acertouBool: Boolean(r.acertou === true || r.acertou === 1 || r.acertou === 'true'),
            tempoNum: typeof r.tempo_resposta === 'number' && !isNaN(r.tempo_resposta) ? r.tempo_resposta : null
        });
    }

    // Ordenação estritamente cronológica
    respostasValidas.sort((a, b) => a.dataObj - b.dataObj);

    const totalPeriodo = respostasValidas.length;

    if (totalPeriodo === 0) {
        const nomePeriodo = periodoEfetivo === '7d' ? 'nos últimos 7 dias' : 'nos últimos 30 dias';
        return {
            usuario_id: id,
            periodo: periodoEfetivo,
            criterio_agrupamento: 'Agrupamento diário por data de realização das questões.',
            tem_dados: false,
            tem_dados_suficientes: false,
            mensagem_insuficiente: `Nenhuma questão foi respondida ${nomePeriodo}.`,
            resumo_periodo: {
                total_questoes: 0,
                acertos: 0,
                erros: 0,
                percentual: 0,
                tempo_medio: null
            },
            serie_temporal: [],
            comparacao_geral: null,
            disciplinas: [],
            assuntos: [],
            destaques: {
                melhoraram: [],
                precisam_atencao: [],
                estaveis: [],
                dados_insuficientes: []
            }
        };
    }

    const acertosPeriodo = respostasValidas.filter(r => r.acertouBool).length;
    const errosPeriodo = totalPeriodo - acertosPeriodo;
    const percentualPeriodo = Math.round((acertosPeriodo / totalPeriodo) * 100);

    const temposValidos = respostasValidas.filter(r => r.tempoNum !== null).map(r => r.tempoNum);
    const tempoMedioPeriodo = temposValidos.length > 0
        ? Math.round(temposValidos.reduce((a, b) => a + b, 0) / temposValidos.length)
        : null;

    // Mapas auxiliares para resolução O(1)
    const mapQuestoes = new Map(questoes.map(q => [Number(q.id), q]));
    const mapAssuntos = new Map(assuntos.map(a => [Number(a.id), a]));
    const mapDisciplinas = new Map(disciplinas.map(d => [Number(d.id), d]));

    // Agrupamento temporal diário
    const mapaDias = new Map();
    let acertosAcumulados = 0;
    let totalAcumulado = 0;

    respostasValidas.forEach(r => {
        const chaveDia = r.dataObj.toISOString().slice(0, 10);
        if (!mapaDias.has(chaveDia)) {
            mapaDias.set(chaveDia, {
                data: chaveDia,
                data_formatada: `${chaveDia.slice(8, 10)}/${chaveDia.slice(5, 7)}/${chaveDia.slice(0, 4)}`,
                dia_mes: `${chaveDia.slice(8, 10)}/${chaveDia.slice(5, 7)}`,
                total: 0,
                acertos: 0,
                erros: 0
            });
        }
        const itemDia = mapaDias.get(chaveDia);
        itemDia.total++;
        if (r.acertouBool) itemDia.acertos++;
        else itemDia.erros++;
    });

    const serieTemporal = Array.from(mapaDias.values()).map(dia => {
        totalAcumulado += dia.total;
        acertosAcumulados += dia.acertos;
        return {
            ...dia,
            percentual: Math.round((dia.acertos / dia.total) * 100),
            percentual_acumulado: Math.round((acertosAcumulados / totalAcumulado) * 100)
        };
    });

    // Comparação entre Resultados (Metade Inicial vs Metade Recente)
    let comparacaoGeral = null;
    const temAmostraGeral = totalPeriodo >= 4;

    if (temAmostraGeral) {
        const metade = Math.floor(totalPeriodo / 2);
        const inicial = respostasValidas.slice(0, metade);
        const recente = respostasValidas.slice(metade);

        const acertosIni = inicial.filter(r => r.acertouBool).length;
        const percIni = Math.round((acertosIni / inicial.length) * 100);

        const acertosRec = recente.filter(r => r.acertouBool).length;
        const percRec = Math.round((acertosRec / recente.length) * 100);

        const delta = percRec - percIni;
        let tendencia = 'estavel';
        let rotuloTendencia = 'Desempenho estável';

        if (delta > 2) {
            tendencia = 'melhoria';
            rotuloTendencia = `Melhoria de +${delta} pp`;
        } else if (delta < -2) {
            tendencia = 'queda';
            rotuloTendencia = `Queda de ${delta} pp`;
        }

        comparacaoGeral = {
            tem_amostra_suficiente: true,
            bloco_inicial: {
                total: inicial.length,
                acertos: acertosIni,
                percentual: percIni
            },
            bloco_recente: {
                total: recente.length,
                acertos: acertosRec,
                percentual: percRec
            },
            delta_pp: delta,
            tendencia,
            rotulo_tendencia: rotuloTendencia,
            texto_explicativo: `Comparando suas primeiras ${inicial.length} questões resolvidas (${percIni}% de acertos) com as ${recente.length} mais recentes (${percRec}% de acertos), registra-se uma variação de ${delta >= 0 ? '+' : ''}${delta} pontos percentuais.`
        };
    } else {
        comparacaoGeral = {
            tem_amostra_suficiente: false,
            mensagem: `São necessárias ao menos 4 questões no período para gerar uma comparação estatística válida (você respondeu ${totalPeriodo}).`
        };
    }

    // Evolução por Disciplina
    const porDisciplina = new Map();
    respostasValidas.forEach(r => {
        const q = mapQuestoes.get(Number(r.questao_id));
        if (!q) return;
        const ass = mapAssuntos.get(Number(q.assunto_id));
        const discId = ass ? Number(ass.disciplina_id) : 0;
        const disc = mapDisciplinas.get(discId);
        const nomeDisc = disc ? disc.nome : 'Outras';

        if (!porDisciplina.has(discId)) {
            porDisciplina.set(discId, {
                id: discId,
                nome: nomeDisc,
                respostas: []
            });
        }
        porDisciplina.get(discId).respostas.push(r);
    });

    const listaDisciplinas = Array.from(porDisciplina.values()).map(d => {
        const tot = d.respostas.length;
        const ac = d.respostas.filter(x => x.acertouBool).length;
        const er = tot - ac;
        const perc = Math.round((ac / tot) * 100);

        let comp = { tem_amostra_suficiente: false, delta_pp: 0, tendencia: 'insuficiente' };
        if (tot >= 4) {
            const m = Math.floor(tot / 2);
            const ini = d.respostas.slice(0, m);
            const rec = d.respostas.slice(m);
            const pIni = Math.round((ini.filter(x => x.acertouBool).length / ini.length) * 100);
            const pRec = Math.round((rec.filter(x => x.acertouBool).length / rec.length) * 100);
            const dpp = pRec - pIni;
            comp = {
                tem_amostra_suficiente: true,
                inicial_percentual: pIni,
                recente_percentual: pRec,
                delta_pp: dpp,
                tendencia: dpp > 2 ? 'melhoria' : dpp < -2 ? 'queda' : 'estavel'
            };
        }

        return {
            id: d.id,
            nome: d.nome,
            total: tot,
            acertos: ac,
            erros: er,
            percentual: perc,
            comparacao: comp
        };
    }).sort((a, b) => b.total - a.total);

    // Evolução por Assunto
    const porAssunto = new Map();
    respostasValidas.forEach(r => {
        const q = mapQuestoes.get(Number(r.questao_id));
        if (!q) return;
        const ass = mapAssuntos.get(Number(q.assunto_id));
        const assId = ass ? Number(ass.id) : 0;
        const assNome = ass ? ass.nome : 'Outros';
        const discId = ass ? Number(ass.disciplina_id) : 0;
        const disc = mapDisciplinas.get(discId);
        const discNome = disc ? disc.nome : 'Geral';

        if (!porAssunto.has(assId)) {
            porAssunto.set(assId, {
                id: assId,
                nome: assNome,
                disciplina_id: discId,
                disciplina_nome: discNome,
                respostas: []
            });
        }
        porAssunto.get(assId).respostas.push(r);
    });

    const listaAssuntos = Array.from(porAssunto.values()).map(a => {
        const tot = a.respostas.length;
        const ac = a.respostas.filter(x => x.acertouBool).length;
        const er = tot - ac;
        const perc = Math.round((ac / tot) * 100);

        let comp = { tem_amostra_suficiente: false, delta_pp: 0, tendencia: 'insuficiente' };
        if (tot >= 4) {
            const m = Math.floor(tot / 2);
            const ini = a.respostas.slice(0, m);
            const rec = a.respostas.slice(m);
            const pIni = Math.round((ini.filter(x => x.acertouBool).length / ini.length) * 100);
            const pRec = Math.round((rec.filter(x => x.acertouBool).length / rec.length) * 100);
            const dpp = pRec - pIni;
            comp = {
                tem_amostra_suficiente: true,
                inicial_percentual: pIni,
                recente_percentual: pRec,
                delta_pp: dpp,
                tendencia: dpp > 2 ? 'melhoria' : dpp < -2 ? 'queda' : 'estavel'
            };
        }

        return {
            id: a.id,
            nome: a.nome,
            disciplina_id: a.disciplina_id,
            disciplina_nome: a.disciplina_nome,
            total: tot,
            acertos: ac,
            erros: er,
            percentual: perc,
            comparacao: comp
        };
    });

    // Destaques de Assuntos
    const melhoraram = listaAssuntos
        .filter(a => a.comparacao.tem_amostra_suficiente && a.comparacao.delta_pp > 0)
        .sort((a, b) => b.comparacao.delta_pp - a.comparacao.delta_pp);

    const precisamAtencao = listaAssuntos
        .filter(a => a.percentual < 60 || (a.comparacao.tem_amostra_suficiente && a.comparacao.delta_pp < 0))
        .sort((a, b) => {
            if (a.comparacao.tem_amostra_suficiente && b.comparacao.tem_amostra_suficiente) {
                return a.comparacao.delta_pp - b.comparacao.delta_pp;
            }
            return a.percentual - b.percentual;
        });

    const estaveis = listaAssuntos
        .filter(a => a.comparacao.tem_amostra_suficiente && Math.abs(a.comparacao.delta_pp) <= 2 && a.percentual >= 60)
        .sort((a, b) => b.percentual - a.percentual);

    const dadosInsuficientes = listaAssuntos
        .filter(a => !a.comparacao.tem_amostra_suficiente)
        .sort((a, b) => b.total - a.total);

    const temDadosSuficientes = serieTemporal.length >= 2 || totalPeriodo >= 4;

    return {
        usuario_id: id,
        periodo: periodoEfetivo,
        criterio_agrupamento: 'Agrupamento diário por data de realização das questões. Cada ponto na linha do tempo reflete o total de questões resolvidas e o aproveitamento apurado naquela data, somado ao histórico acumulado.',
        tem_dados: true,
        tem_dados_suficientes: temDadosSuficientes,
        mensagem_insuficiente: temDadosSuficientes
            ? null
            : 'Responda mais questões em datas diferentes para traçar uma curva de evolução temporal consistente.',
        resumo_periodo: {
            total_questoes: totalPeriodo,
            acertos: acertosPeriodo,
            erros: errosPeriodo,
            percentual: percentualPeriodo,
            tempo_medio: tempoMedioPeriodo
        },
        serie_temporal: serieTemporal,
        comparacao_geral: comparacaoGeral,
        disciplinas: listaDisciplinas,
        assuntos: listaAssuntos,
        destaques: {
            melhoraram,
            precisam_atencao: precisamAtencao,
            estaveis,
            dados_insuficientes: dadosInsuficientes
        }
    };
}

async function buscarEvolucao(req, res) {
    try {
        const { usuario_id } = req.params;
        const idUsuario = Number(usuario_id);

        if (!idUsuario || isNaN(idUsuario)) {
            return res.status(400).json({
                sucesso: false,
                mensagem: 'ID de usuário inválido.'
            });
        }

        const periodo = req.query.periodo || 'tudo';
        const evolucao = await calcularEvolucaoUsuario(idUsuario, periodo);

        res.json({
            sucesso: true,
            evolucao
        });

    } catch (erro) {
        console.error('ERRO AO BUSCAR EVOLUÇÃO:', erro);

        res.status(500).json({
            sucesso: false,
            mensagem: 'Erro ao buscar evolução do desempenho.'
        });
    }
}

// ==========================================
// CRIAR PLANO DE ESTUDOS
// ==========================================

async function criarPlano(req, res) {
    try {
        const {
            usuario_id,
            nome_plano,
            horas_semana,
            data_inicio,
            data_fim,
            disciplinas
        } = req.body;

        if (
            !usuario_id ||
            !nome_plano ||
            horas_semana === undefined ||
            horas_semana === null ||
            horas_semana === '' ||
            !data_inicio ||
            !data_fim ||
            !disciplinas ||
            disciplinas.length === 0
        ) {
            return res.status(400).json({
                sucesso: false,
                mensagem: 'Preencha todos os dados do plano.'
            });
        }

        const horasValidadas = Number(horas_semana);
        if (isNaN(horasValidadas) || horasValidadas <= 0 || horasValidadas > 168) {
            return res.status(400).json({
                sucesso: false,
                mensagem: 'As horas semanais devem ser um número válido entre 1 e 168.'
            });
        }

        if (String(data_fim) < String(data_inicio)) {
            return res.status(400).json({
                sucesso: false,
                mensagem: 'A data de término não pode ser anterior à data de início.'
            });
        }

        const usuarios = await db.getTable('usuarios');
        const usuarioExiste = usuarios.some(u => Number(u.id) === Number(usuario_id));
        if (!usuarioExiste) {
            return res.status(404).json({
                sucesso: false,
                mensagem: 'Usuário não encontrado.'
            });
        }

        const todasDisciplinas = await db.getTable('disciplinas');
        for (const disciplinaId of disciplinas) {
            const existe = todasDisciplinas.some(d => Number(d.id) === Number(disciplinaId));
            if (!existe) {
                return res.status(400).json({
                    sucesso: false,
                    mensagem: `Disciplina com ID ${disciplinaId} não encontrada.`
                });
            }
        }

        const metas = await db.getTable('metas');
        const planoDuplicado = metas.some(
            m => Number(m.usuario_id) === Number(usuario_id) &&
                 (m.nome_plano || '').toLowerCase().trim() === String(nome_plano).toLowerCase().trim()
        );
        if (planoDuplicado) {
            return res.status(400).json({
                sucesso: false,
                mensagem: 'Já existe um plano com este nome. Escolha outro nome ou edite o plano existente.'
            });
        }

        // Criar registros de metas
        const novasMetas = disciplinas.map(disciplinaId => ({
            usuario_id: Number(usuario_id),
            nome_plano: String(nome_plano).trim(),
            disciplina_id: Number(disciplinaId),
            horas_semana: Number(horas_semana),
            data_inicio,
            data_fim,
            status: 'ativa'
        }));

        await db.insertMany('metas', novasMetas);

        res.json({
            sucesso: true,
            mensagem: 'Plano de estudos criado com sucesso!'
        });

    } catch (erro) {
        console.error('ERRO AO CRIAR PLANO:', erro);

        res.status(500).json({
            sucesso: false,
            mensagem: 'Erro ao criar plano de estudos.'
        });
    }
}

// ==========================================
// BUSCAR PLANOS DE ESTUDOS
// ==========================================

async function buscarPlanos(req, res) {
    try {
        const { usuario_id } = req.params;

        const metas = await db.getTable('metas');
        const disciplinas = await db.getTable('disciplinas');

        const mapDisciplinas = new Map();
        disciplinas.forEach(d => mapDisciplinas.set(Number(d.id), d.nome));

        const planosUsuario = metas
            .filter(m => Number(m.usuario_id) === Number(usuario_id))
            .sort((a, b) => (a.data_inicio || '').localeCompare(b.data_inicio || ''))
            .map(m => ({
                nome_plano: m.nome_plano,
                horas_semana: m.horas_semana,
                data_inicio: m.data_inicio,
                data_fim: m.data_fim,
                status: m.status,
                disciplina: mapDisciplinas.get(Number(m.disciplina_id)) || 'Desconhecida'
            }));

        res.json({
            sucesso: true,
            planos: planosUsuario
        });

    } catch (erro) {
        console.error('ERRO AO BUSCAR PLANOS:', erro);

        res.status(500).json({
            sucesso: false,
            mensagem: 'Erro ao buscar planos de estudos.'
        });
    }
}

// ==========================================
// EDITAR PLANO DE ESTUDOS
// ==========================================

async function editarPlano(req, res) {
    try {
        let nomeAtual = req.params.nome_plano || '';
        try {
            if (nomeAtual.includes('%')) {
                nomeAtual = decodeURIComponent(nomeAtual);
            }
        } catch (_) {}
        nomeAtual = String(nomeAtual).trim();

        const {
            usuario_id,
            nome_plano,
            horas_semana,
            data_inicio,
            data_fim,
            disciplinas
        } = req.body;

        if (
            !usuario_id ||
            !nome_plano ||
            horas_semana === undefined ||
            horas_semana === null ||
            horas_semana === '' ||
            !data_inicio ||
            !data_fim ||
            !disciplinas ||
            disciplinas.length === 0
        ) {
            return res.status(400).json({
                sucesso: false,
                mensagem: 'Preencha todos os dados do plano.'
            });
        }

        const horasValidadas = Number(horas_semana);
        if (isNaN(horasValidadas) || horasValidadas <= 0 || horasValidadas > 168) {
            return res.status(400).json({
                sucesso: false,
                mensagem: 'As horas semanais devem ser um número válido entre 1 e 168.'
            });
        }

        if (String(data_fim) < String(data_inicio)) {
            return res.status(400).json({
                sucesso: false,
                mensagem: 'A data de término não pode ser anterior à data de início.'
            });
        }

        const usuarios = await db.getTable('usuarios');
        const usuarioExiste = usuarios.some(u => Number(u.id) === Number(usuario_id));
        if (!usuarioExiste) {
            return res.status(404).json({
                sucesso: false,
                mensagem: 'Usuário não encontrado.'
            });
        }

        const todasDisciplinas = await db.getTable('disciplinas');
        for (const disciplinaId of disciplinas) {
            const existe = todasDisciplinas.some(d => Number(d.id) === Number(disciplinaId));
            if (!existe) {
                return res.status(400).json({
                    sucesso: false,
                    mensagem: `Disciplina com ID ${disciplinaId} não encontrada.`
                });
            }
        }

        const metas = await db.getTable('metas');
        const metasDoUsuario = metas.filter(m => Number(m.usuario_id) === Number(usuario_id));

        // Verifica se o plano a ser editado pertence a este usuário
        const planoExiste = metasDoUsuario.some(
            m => (m.nome_plano || '').trim() === nomeAtual ||
                 (m.nome_plano || '').trim().toLowerCase() === nomeAtual.toLowerCase()
        );
        if (!planoExiste) {
            return res.status(404).json({
                sucesso: false,
                mensagem: 'Plano não encontrado para este usuário.'
            });
        }

        const outroPlanoComMesmoNome = metasDoUsuario.some(
            m => (m.nome_plano || '').trim().toLowerCase() !== nomeAtual.toLowerCase() &&
                 (m.nome_plano || '').toLowerCase().trim() === String(nome_plano).toLowerCase().trim()
        );
        if (outroPlanoComMesmoNome) {
            return res.status(400).json({
                sucesso: false,
                mensagem: 'Já existe outro plano com este nome. Escolha um nome diferente.'
            });
        }

        // Executar a remoção das antigas e inclusão das novas em transação atômica
        await db.transaction(async (database) => {
            const metasTable = database.tables.metas;
            if (metasTable && Array.isArray(metasTable.data)) {
                // Remove as versões antigas do plano
                metasTable.data = metasTable.data.filter(
                    m => !(Number(m.usuario_id) === Number(usuario_id) &&
                          ((m.nome_plano || '').trim() === nomeAtual ||
                           (m.nome_plano || '').trim().toLowerCase() === nomeAtual.toLowerCase()))
                );

                // Insere as novas versões atualizadas
                for (const disciplinaId of disciplinas) {
                    const nextId = db.getNextId(metasTable.data);
                    metasTable.data.push({
                        id: nextId,
                        usuario_id: Number(usuario_id),
                        nome_plano: String(nome_plano).trim(),
                        disciplina_id: Number(disciplinaId),
                        horas_semana: horasValidadas,
                        data_inicio,
                        data_fim,
                        status: 'ativa'
                    });
                }
            }
        });

        res.json({
            sucesso: true,
            mensagem: 'Plano atualizado com sucesso!'
        });

    } catch (erro) {
        console.error('ERRO AO EDITAR PLANO:', erro);

        res.status(500).json({
            sucesso: false,
            mensagem: 'Erro ao editar plano de estudos.'
        });
    }
}

// ==========================================
// EXCLUIR PLANO DE ESTUDOS
// ==========================================

async function excluirPlano(req, res) {
    try {
        let nomePlano = req.params.nome_plano || '';
        try {
            if (nomePlano.includes('%')) {
                nomePlano = decodeURIComponent(nomePlano);
            }
        } catch (_) {}
        nomePlano = String(nomePlano).trim();

        const usuario_id = req.body?.usuario_id || req.query?.usuario_id;

        if (!usuario_id) {
            return res.status(400).json({
                sucesso: false,
                mensagem: 'Usuário não informado.'
            });
        }

        const metas = await db.getTable('metas');
        const planoExiste = metas.some(
            m => Number(m.usuario_id) === Number(usuario_id) &&
                 ((m.nome_plano || '').trim() === nomePlano ||
                  (m.nome_plano || '').trim().toLowerCase() === nomePlano.toLowerCase())
        );

        if (!planoExiste) {
            return res.status(404).json({
                sucesso: false,
                mensagem: 'Plano não encontrado para este usuário.'
            });
        }

        await db.deleteWhere(
            'metas',
            m => Number(m.usuario_id) === Number(usuario_id) &&
                 ((m.nome_plano || '').trim() === nomePlano ||
                  (m.nome_plano || '').trim().toLowerCase() === nomePlano.toLowerCase())
        );

        res.json({
            sucesso: true,
            mensagem: 'Plano excluído com sucesso!'
        });

    } catch (erro) {
        console.error('ERRO AO EXCLUIR PLANO:', erro);

        res.status(500).json({
            sucesso: false,
            mensagem: 'Erro ao excluir plano de estudos.'
        });
    }
}

// ==========================================
// CÁLCULO DE PLANEJAMENTO ADAPTATIVO
// Conecta o desempenho real do aluno às prioridades de estudo e tempo semanal
// ==========================================

function distribuirHorasProporcionais(horasTotal, itens) {
    if (!horasTotal || horasTotal <= 0 || !itens || itens.length === 0) {
        return [];
    }

    const totalHoras = Number(horasTotal);
    const passo = (totalHoras % 0.5 === 0) ? 0.5 : 0.1;
    const totalPassos = Math.round(totalHoras / passo);

    const maxItens = Math.max(1, Math.min(itens.length, totalPassos, 6));
    const itensEscolhidos = itens.slice(0, maxItens);

    const somaPesos = itensEscolhidos.reduce((acc, it) => acc + (it.peso || 1), 0);

    const cotas = itensEscolhidos.map(it => ((it.peso || 1) / somaPesos) * totalPassos);
    let passosAlocados = cotas.map(c => Math.max(1, Math.floor(c)));
    let somaPassos = passosAlocados.reduce((a, b) => a + b, 0);

    if (somaPassos > totalPassos) {
        for (let i = passosAlocados.length - 1; i >= 0 && somaPassos > totalPassos; i--) {
            if (passosAlocados[i] > 1) {
                passosAlocados[i]--;
                somaPassos--;
            }
        }
        while (somaPassos > totalPassos && passosAlocados.length > 1) {
            somaPassos -= passosAlocados.pop();
            itensEscolhidos.pop();
        }
    }

    while (somaPassos < totalPassos) {
        let maxResto = -1;
        let melhorIdx = 0;
        for (let i = 0; i < itensEscolhidos.length; i++) {
            const resto = cotas[i] - Math.floor(cotas[i]);
            if (resto > maxResto) {
                maxResto = resto;
                melhorIdx = i;
            }
        }
        passosAlocados[melhorIdx]++;
        somaPassos++;
    }

    const resultado = itensEscolhidos.map((it, idx) => {
        const horas = Number((passosAlocados[idx] * passo).toFixed(1));
        return {
            ...it,
            horas_sugeridas: horas,
            percentual_tempo: Math.round((horas / totalHoras) * 100)
        };
    });

    // Assegura rigorosamente que a soma dos tempos sugeridos nunca ultrapasse totalHoras
    let somaReal = resultado.reduce((acc, it) => acc + it.horas_sugeridas, 0);
    somaReal = Number(somaReal.toFixed(1));
    if (somaReal > totalHoras && resultado.length > 0) {
        const excedente = Number((somaReal - totalHoras).toFixed(1));
        const ultimo = resultado[resultado.length - 1];
        ultimo.horas_sugeridas = Math.max(0.1, Number((ultimo.horas_sugeridas - excedente).toFixed(1)));
        ultimo.percentual_tempo = Math.round((ultimo.horas_sugeridas / totalHoras) * 100);
    }

    return resultado;
}

async function calcularPlanejamentoAdaptativo(idUsuario, nomePlano = null) {
    const id = Number(idUsuario);

    const [metas, todasDisciplinas, todosAssuntos, desempenho, evolucao, redacoes] = await Promise.all([
        db.getTable('metas'),
        db.getTable('disciplinas'),
        db.getTable('assuntos'),
        calcularDesempenhoUsuario(id),
        calcularEvolucaoUsuario(id, 'tudo'),
        db.getTable('redacoes')
    ]);

    const metasUsuario = metas.filter(m => Number(m.usuario_id) === id);

    // Processa redações do estudante
    const redacoesUsuario = redacoes.filter(r => Number(r.usuario_id) === id);
    const evolucaoRedacoes = processarEvolucaoRedacoes(redacoesUsuario);
    const dificuldadesRedacoes = identificarDificuldadesRecorrentesRedacao(evolucaoRedacoes.serie_temporal || []);

    // Identifica os planos do usuário
    const planosMap = new Map();
    metasUsuario.forEach(m => {
        if (!planosMap.has(m.nome_plano)) {
            planosMap.set(m.nome_plano, {
                nome_plano: m.nome_plano,
                horas_semana: Number(m.horas_semana) || 0,
                data_inicio: m.data_inicio,
                data_fim: m.data_fim,
                status: m.status || 'ativa',
                disciplinas_ids: []
            });
        }
        planosMap.get(m.nome_plano).disciplinas_ids.push(Number(m.disciplina_id));
    });

    let planoRef = null;
    if (planosMap.size > 0) {
        if (nomePlano && planosMap.has(nomePlano)) {
            planoRef = planosMap.get(nomePlano);
        } else {
            planoRef = Array.from(planosMap.values())[0];
        }
    }

    const temPlano = Boolean(planoRef);
    const horasSemanaisTotal = temPlano ? planoRef.horas_semana : null;
    const disciplinasFiltradasIds = temPlano
        ? planoRef.disciplinas_ids
        : todasDisciplinas.map(d => Number(d.id));

    const mapDisciplinas = new Map(todasDisciplinas.map(d => [Number(d.id), d]));

    // Filtra assuntos elegíveis considerando a estrutura das disciplinas
    const assuntosElegiveis = todosAssuntos.filter(a => {
        const discId = Number(a.disciplina_id);
        if (!disciplinasFiltradasIds.includes(discId)) return false;

        const ehDisciplinaComAreas = [2, 3, 4].includes(discId);
        if (ehDisciplinaComAreas) {
            return a.area_id !== undefined && a.area_id !== null && a.area_id !== '';
        } else {
            return a.area_id === undefined || a.area_id === null || a.area_id === '';
        }
    });

    const mapDesempenhoAssunto = new Map(desempenho.assuntos.map(a => [Number(a.id), a]));
    const mapEvolucaoAssunto = new Map(evolucao.assuntos.map(a => [Number(a.id), a]));

    // Classifica prioridades conforme as 4 faixas de desempenho + regra de dados insuficientes
    const prioridadesCalculadas = assuntosElegiveis.map(assunto => {
        const dAssunto = mapDesempenhoAssunto.get(Number(assunto.id));
        const evAssunto = mapEvolucaoAssunto.get(Number(assunto.id));
        const disc = mapDisciplinas.get(Number(assunto.disciplina_id));
        const discNome = disc ? disc.nome : 'Geral';

        const totalRespostas = dAssunto ? dAssunto.total : 0;
        const acertos = dAssunto ? dAssunto.acertos : 0;
        const erros = dAssunto ? dAssunto.erros : 0;
        const percentual = dAssunto ? dAssunto.percentual : null;

        let nivelPrioridade = 'diagnostico';
        let tipoPrioridade = 'insuficiente';
        let rotuloPrioridade = 'Diagnóstico Inicial';
        let focoPedagogico = 'Sessão inicial com questões para calibração do diagnóstico.';
        let motivo = '';
        let conf = 'insuficiente';
        let pesoTempo = 2.5;

        // Histórico e tendência de evolução
        let tendenciaEvolucao = 'estavel';
        let explicacaoEvolucao = '';
        let deltaPp = 0;

        if (evAssunto && evAssunto.comparacao && evAssunto.comparacao.tem_amostra_suficiente) {
            deltaPp = evAssunto.comparacao.delta_pp;
            if (deltaPp > 2) {
                tendenciaEvolucao = 'melhoria';
                if (percentual !== null && percentual >= 60) {
                    explicacaoEvolucao = `Rendimento recente subiu +${deltaPp} pp (superou o patamar crítico). Prioridade reduzida com o avanço no conteúdo.`;
                } else {
                    explicacaoEvolucao = `Rendimento recente subiu +${deltaPp} pp. A prioridade está se ajustando favoravelmente ao seu progresso.`;
                }
            } else if (deltaPp < -2) {
                tendenciaEvolucao = 'queda';
                if (percentual !== null && percentual < 60) {
                    explicacaoEvolucao = `Rendimento recente caiu ${deltaPp} pp. Prioridade elevada recentemente para reforçar lacunas identificadas.`;
                } else {
                    explicacaoEvolucao = `Rendimento recente oscilou ${deltaPp} pp. Recomenda-se atenção preventiva nas próximas sessões.`;
                }
            } else {
                tendenciaEvolucao = 'estavel';
                explicacaoEvolucao = 'Rendimento estável ao longo das últimas questões resolvidas.';
            }
        }

        if (totalRespostas < 3) {
            // Regra 2: menos de 3 respostas = evidência insuficiente
            nivelPrioridade = 'diagnostico';
            tipoPrioridade = 'insuficiente';
            rotuloPrioridade = 'Diagnóstico Inicial Necessário';
            conf = 'insuficiente';
            focoPedagogico = 'Sessão inicial com questões para calibração do diagnóstico.';
            motivo = totalRespostas === 0
                ? 'Nenhuma questão respondida ainda neste assunto. Recomenda-se realizar uma prática diagnóstica complementar.'
                : `Apenas ${totalRespostas} ${totalRespostas === 1 ? 'questão respondida' : 'questões respondidas'} (amostra insuficiente). Responda ao menos 3 questões para uma análise estatística confiável.`;
            pesoTempo = totalRespostas > 0 ? 3.0 : 2.0;
        } else {
            conf = totalRespostas >= 5 ? 'consolidado' : 'inicial';

            if (percentual < 40) {
                nivelPrioridade = 'alta';
                tipoPrioridade = 'critico';
                rotuloPrioridade = 'Prioridade Alta (Crítico)';
                focoPedagogico = 'Foco em revisão da teoria e questões fáceis.';
                motivo = `Aproveitamento de ${percentual}% em ${totalRespostas} questões. Conteúdo com índice elevado de erros que demanda reconstrução de conceitos teóricos e prática inicial.`;
                pesoTempo = 4.5;
            } else if (percentual < 60) {
                nivelPrioridade = 'alta';
                tipoPrioridade = 'reforco';
                rotuloPrioridade = 'Prioridade Alta (Reforço)';
                focoPedagogico = 'Combinação de revisão e prática intensiva.';
                motivo = `Aproveitamento de ${percentual}% em ${totalRespostas} questões. Conteúdo em fase de consolidação que necessita de reforço prático direcionado.`;
                pesoTempo = 3.5;
            } else if (percentual < 80) {
                nivelPrioridade = 'media';
                tipoPrioridade = 'intermediario';
                rotuloPrioridade = 'Prioridade Intermediária';
                focoPedagogico = 'Questões de dificuldade média e revisão dos erros.';
                motivo = `Aproveitamento de ${percentual}% em ${totalRespostas} questões. Domínio satisfatório com espaço para aprimoramento em questões médias.`;
                pesoTempo = 2.0;
            } else {
                nivelPrioridade = 'baixa';
                tipoPrioridade = 'manutencao';
                rotuloPrioridade = 'Manutenção e Aprofundamento';
                focoPedagogico = 'Questões mais desafiadoras e manutenção do ritmo.';
                motivo = `Aproveitamento de ${percentual}% em ${totalRespostas} questões. Excelente retenção; manter contato periódico para sustentação.`;
                pesoTempo = 1.0;
            }
        }

        let rank = 6;
        if (tipoPrioridade === 'critico') rank = 1;
        else if (tipoPrioridade === 'reforco') rank = 2;
        else if (tipoPrioridade === 'intermediario') rank = 3;
        else if (totalRespostas > 0 && totalRespostas < 3) rank = 4; // iniciado mas pendente de diagnóstico
        else if (tipoPrioridade === 'manutencao') rank = 5;
        else rank = 6; // não iniciado ainda

        return {
            assunto_id: Number(assunto.id),
            assunto_nome: assunto.nome,
            disciplina_id: Number(assunto.disciplina_id),
            disciplina_nome: discNome,
            total_respostas: totalRespostas,
            acertos: acertos,
            erros: erros,
            percentual: percentual,
            confiabilidade: conf,
            nivel_prioridade: nivelPrioridade,
            tipo_prioridade: tipoPrioridade,
            rotulo_prioridade: rotuloPrioridade,
            foco_pedagogico: focoPedagogico,
            motivo: motivo,
            peso_tempo: pesoTempo,
            rank_prioridade: rank,
            tendencia_evolucao: tendenciaEvolucao,
            delta_pp: deltaPp,
            explicacao_evolucao: explicacaoEvolucao,
            link_estudo: `estudar.html?assunto=${assunto.id}&disciplina=${assunto.disciplina_id}&adaptativo=true`
        };
    });

    // Ordenação determinística das prioridades
    prioridadesCalculadas.sort((a, b) => {
        if (a.rank_prioridade !== b.rank_prioridade) return a.rank_prioridade - b.rank_prioridade;
        if (a.percentual !== null && b.percentual !== null && a.percentual !== b.percentual) return a.percentual - b.percentual;
        if (b.total_respostas !== a.total_respostas) return b.total_respostas - a.total_respostas;
        return a.assunto_nome.localeCompare(b.assunto_nome, 'pt-BR');
    });

    // Distribuição do tempo semanal informado
    let distribuicaoTempo = [];
    const horasDisponiveis = horasSemanaisTotal || 0;

    if (horasDisponiveis > 0) {
        const temDadosSuficientesGeral = desempenho.total_questoes >= 3 || evolucaoRedacoes.total_corrigidas >= 2;

        if (!temDadosSuficientesGeral && prioridadesCalculadas.length > 0) {
            // Distribuição equilibrada entre as disciplinas do plano quando não há dados suficientes
            const disciplinasItens = disciplinasFiltradasIds.map(discId => {
                const disc = mapDisciplinas.get(discId);
                return {
                    tipo_item: 'disciplina',
                    disciplina_id: discId,
                    disciplina_nome: disc ? disc.nome : 'Disciplina',
                    peso: 1.0,
                    rotulo_estrategico: 'Distribuição Inicial Equilibrada',
                    explicacao: `Carga horária padrão distribuída igualmente. Conforme você responder questões e enviar redações, o plano adaptará o tempo automaticamente às suas necessidades.`
                };
            });

            distribuicaoTempo = distribuirHorasProporcionais(horasDisponiveis, disciplinasItens);
        } else if (prioridadesCalculadas.length > 0 || (dificuldadesRedacoes.dificuldades_recorrentes && dificuldadesRedacoes.dificuldades_recorrentes.length > 0)) {
            // Tópicos prioritários para distribuição
            const topicosParaDistribuicao = prioridadesCalculadas.slice(0, 5).map(p => ({
                tipo_item: 'assunto',
                assunto_id: p.assunto_id,
                assunto_nome: p.assunto_nome,
                disciplina_id: p.disciplina_id,
                disciplina_nome: p.disciplina_nome,
                rotulo_prioridade: p.rotulo_prioridade,
                foco_pedagogico: p.foco_pedagogico,
                motivo: p.motivo,
                link_estudo: p.link_estudo,
                peso: p.peso_tempo
            }));

            // Integra dificuldades recorrentes em redação ao planejamento de tempo semanal
            if (dificuldadesRedacoes.dificuldades_recorrentes && dificuldadesRedacoes.dificuldades_recorrentes.length > 0) {
                dificuldadesRedacoes.dificuldades_recorrentes.slice(0, 2).forEach(dr => {
                    topicosParaDistribuicao.unshift({
                        tipo_item: 'redacao',
                        assunto_id: null,
                        assunto_nome: `Redação: ${dr.titulo}`,
                        disciplina_id: 1,
                        disciplina_nome: 'Redação & Linguagens',
                        rotulo_prioridade: 'Prioridade Alta (Redação)',
                        foco_pedagogico: dr.atividade_pratica,
                        motivo: dr.evidencia,
                        link_estudo: 'redacao.html',
                        peso: 4.0 // Peso compatível com prioridade crítica
                    });
                });
            }

            distribuicaoTempo = distribuirHorasProporcionais(horasDisponiveis, topicosParaDistribuicao);
        }
    }

    // Proposta de ajuste adaptativo transparente (sem alterar o plano existente sem ação do estudante)
    const propostaAjuste = {
        tem_proposta: temPlano && distribuicaoTempo.length > 0,
        horas_semanais: horasDisponiveis,
        disciplinas_atuais: planoRef ? planoRef.disciplinas_ids.map(dId => mapDisciplinas.get(dId)?.nome || 'Disciplina') : [],
        distribuicao_sugerida: distribuicaoTempo,
        motivo_ajuste: dificuldadesRedacoes.dificuldades_recorrentes?.length > 0
            ? `Identificamos ${dificuldadesRedacoes.dificuldades_recorrentes.length} padrão(ões) de dificuldade recorrente na sua escrita que demandam atenção semanal.`
            : 'Ajuste adaptativo proporcional ao seu rendimento recente nas questões.',
        requer_confirmacao_estudante: true
    };

    return {
        sucesso: true,
        usuario_id: id,
        todos_planos: Array.from(planosMap.values()).map(p => ({
            nome: p.nome_plano,
            horas_semana: p.horas_semana,
            data_inicio: p.data_inicio,
            data_fim: p.data_fim,
            status: p.status,
            disciplinas: p.disciplinas_ids.map(dId => mapDisciplinas.get(dId)?.nome || 'Disciplina')
        })),
        plano_ativo: planoRef ? {
            nome: planoRef.nome_plano,
            horas_semana: planoRef.horas_semana,
            data_inicio: planoRef.data_inicio,
            data_fim: planoRef.data_fim,
            status: planoRef.status,
            disciplinas: planoRef.disciplinas_ids.map(dId => mapDisciplinas.get(dId)?.nome || 'Disciplina')
        } : null,
        tem_plano_cadastrado: temPlano,
        tem_dados_suficientes: desempenho.total_questoes >= 3 || evolucaoRedacoes.total_corrigidas >= 2,
        horas_semanais_disponiveis: horasDisponiveis,
        resumo_desempenho: {
            total_questoes: desempenho.total_questoes,
            acertos: desempenho.acertos,
            erros: desempenho.erros,
            percentual: desempenho.percentual,
            total_redacoes: evolucaoRedacoes.total_corrigidas,
            media_redacao: evolucaoRedacoes.media_geral
        },
        evolucao_redacoes: evolucaoRedacoes,
        dificuldades_recorrentes_redacao: dificuldadesRedacoes,
        prioridades_recomendadas: prioridadesCalculadas.slice(0, 8),
        assuntos_reforco: prioridadesCalculadas.filter(p => ['critico', 'reforco'].includes(p.tipo_prioridade)),
        assuntos_diagnostico_pendente: prioridadesCalculadas.filter(p => p.tipo_prioridade === 'insuficiente'),
        distribuicao_tempo_semanal: distribuicaoTempo,
        proposta_ajuste_adaptativo: propostaAjuste
    };
}

// ==========================================
// APLICAR AJUSTE ADAPTATIVO CONFIRMADO PELO ESTUDANTE
// ==========================================

async function aplicarPlanoAdaptativo(req, res) {
    try {
        const { usuario_id, nome_plano } = req.body;
        const idUsuario = Number(usuario_id);

        if (!idUsuario || isNaN(idUsuario)) {
            return res.status(400).json({
                sucesso: false,
                mensagem: 'ID de usuário inválido.'
            });
        }

        const metas = await db.getTable('metas');
        const metasUsuario = metas.filter(m => Number(m.usuario_id) === idUsuario);

        if (metasUsuario.length === 0) {
            return res.status(404).json({
                sucesso: false,
                mensagem: 'Nenhum plano existente encontrado para atualizar.'
            });
        }

        const planoAlvo = nome_plano
            ? metasUsuario.find(m => (m.nome_plano || '').toLowerCase().trim() === String(nome_plano).toLowerCase().trim())
            : metasUsuario[0];

        if (!planoAlvo) {
            return res.status(404).json({
                sucesso: false,
                mensagem: 'Plano especificado não foi encontrado.'
            });
        }

        const planejamento = await calcularPlanejamentoAdaptativo(idUsuario, planoAlvo.nome_plano);

        res.json({
            sucesso: true,
            mensagem: 'Plano adaptativo confirmado com sucesso pelo estudante!',
            plano: planejamento.plano_ativo,
            distribuicao_aplicada: planejamento.distribuicao_tempo_semanal
        });

    } catch (erro) {
        console.error('ERRO AO APLICAR PLANO ADAPTATIVO:', erro);
        res.status(500).json({
            sucesso: false,
            mensagem: 'Erro ao aplicar atualizações ao plano.'
        });
    }
}

async function buscarPlanejamentoAdaptativo(req, res) {
    try {
        const { usuario_id } = req.params;
        const idUsuario = Number(usuario_id);

        if (!idUsuario || isNaN(idUsuario)) {
            return res.status(400).json({
                sucesso: false,
                mensagem: 'ID de usuário inválido.'
            });
        }

        let nomePlano = req.query.plano ? String(req.query.plano).trim() : null;
        if (nomePlano) {
            try {
                if (nomePlano.includes('%')) {
                    nomePlano = decodeURIComponent(nomePlano);
                }
            } catch (_) {}
        }
        const planejamento = await calcularPlanejamentoAdaptativo(idUsuario, nomePlano);

        res.json({
            sucesso: true,
            planejamento
        });

    } catch (erro) {
        console.error('ERRO AO BUSCAR PLANEJAMENTO ADAPTATIVO:', erro);

        res.status(500).json({
            sucesso: false,
            mensagem: 'Erro ao gerar planejamento adaptativo.'
        });
    }
}

// ==========================================
// ENVIAR DÚVIDA DO USUÁRIO
// ==========================================

async function enviarDuvida(req, res) {
    try {
        const {
            usuario_id,
            disciplina_id,
            disciplina,
            titulo,
            descricao
        } = req.body;

        if (!usuario_id || (!disciplina_id && !disciplina) || !titulo || !descricao) {
            return res.status(400).json({
                sucesso: false,
                mensagem: 'Preencha todos os campos da dúvida.'
            });
        }

        const tituloLimpo = String(titulo).trim();
        const descricaoLimpa = String(descricao).trim();

        if (!tituloLimpo || !descricaoLimpa) {
            return res.status(400).json({
                sucesso: false,
                mensagem: 'Título e descrição não podem ser vazios.'
            });
        }

        const usuarios = await db.getTable('usuarios');
        const usuarioExiste = usuarios.some(u => Number(u.id) === Number(usuario_id));

        if (!usuarioExiste) {
            return res.status(404).json({
                sucesso: false,
                mensagem: 'Usuário não encontrado.'
            });
        }

        const disciplinas = await db.getTable('disciplinas');
        let resolvedDisciplinaId = null;

        if (disciplina_id) {
            const disc = disciplinas.find(d => Number(d.id) === Number(disciplina_id));
            if (disc) {
                resolvedDisciplinaId = Number(disc.id);
            }
        }

        if (!resolvedDisciplinaId && disciplina) {
            const discNome = String(disciplina).trim().toLowerCase();
            const disc = disciplinas.find(d => d.nome.trim().toLowerCase() === discNome);
            if (disc) {
                resolvedDisciplinaId = Number(disc.id);
            }
        }

        if (!resolvedDisciplinaId) {
            return res.status(400).json({
                sucesso: false,
                mensagem: 'Disciplina inválida.'
            });
        }

        const resultado = await db.insert('duvidas', {
            usuario_id: Number(usuario_id),
            professor_id: null,
            disciplina_id: resolvedDisciplinaId,
            titulo: tituloLimpo,
            descricao: descricaoLimpa,
            resposta: null,
            status: 'Pendente',
            data_criacao: new Date().toISOString(),
            data_resposta: null
        });

        res.status(201).json({
            sucesso: true,
            mensagem: 'Dúvida enviada com sucesso!',
            duvida_id: resultado.insertId
        });

    } catch (erro) {
        console.error('ERRO AO ENVIAR DÚVIDA:', erro);

        res.status(500).json({
            sucesso: false,
            mensagem: 'Erro ao enviar dúvida.'
        });
    }
}

// ==========================================
// BUSCAR DÚVIDAS DO USUÁRIO
// ==========================================

async function buscarDuvidas(req, res) {
    try {
        const { usuario_id } = req.params;

        if (!usuario_id) {
            return res.status(400).json({
                sucesso: false,
                mensagem: 'ID do usuário é obrigatório.'
            });
        }

        const duvidas = await db.getTable('duvidas');
        const disciplinas = await db.getTable('disciplinas');

        const mapDisciplinas = new Map();
        disciplinas.forEach(d => mapDisciplinas.set(Number(d.id), d.nome));

        const duvidasUsuario = duvidas
            .filter(d => Number(d.usuario_id) === Number(usuario_id))
            .sort((a, b) => {
                const dataA = a.data_criacao || '';
                const dataB = b.data_criacao || '';
                if (dataA && dataB) {
                    return dataB.localeCompare(dataA);
                }
                return Number(b.id || 0) - Number(a.id || 0);
            })
            .map(d => {
                let statusNormalizado = 'Pendente';
                if (d.resposta && String(d.resposta).trim().length > 0) {
                    statusNormalizado = 'Respondida';
                } else if (d.status === 'respondida' || d.status === 'Respondida') {
                    statusNormalizado = 'Respondida';
                } else {
                    statusNormalizado = 'Pendente';
                }

                return {
                    id: d.id,
                    usuario_id: Number(d.usuario_id),
                    professor_id: d.professor_id !== undefined ? d.professor_id : null,
                    disciplina_id: Number(d.disciplina_id),
                    disciplina: mapDisciplinas.get(Number(d.disciplina_id)) || 'Geral',
                    titulo: d.titulo,
                    descricao: d.descricao,
                    resposta: d.resposta || null,
                    status: statusNormalizado,
                    data_criacao: d.data_criacao,
                    data_resposta: d.data_resposta || null
                };
            });

        res.json({
            sucesso: true,
            duvidas: duvidasUsuario
        });

    } catch (erro) {
        console.error('ERRO AO BUSCAR DÚVIDAS:', erro);

        res.status(500).json({
            sucesso: false,
            mensagem: 'Erro ao buscar dúvidas.'
        });
    }
}

// ==========================================
// GERAR ORIENTAÇÃO PERSONALIZADA COM GEMINI
// ==========================================

const cacheOrientacaoIA = new Map();

async function gerarOrientacaoIA(req, res) {
    try {
        const { usuario_id } = req.params;
        const idUsuario = Number(usuario_id);

        if (!idUsuario || isNaN(idUsuario)) {
            return res.status(400).json({
                sucesso: false,
                mensagem: 'ID de usuário inválido.'
            });
        }

        // 1. Verificação de autorização / isolamento entre usuários
        const authHeader = req.headers['x-usuario-id'];
        if (authHeader && Number(authHeader) !== idUsuario) {
            return res.status(403).json({
                sucesso: false,
                mensagem: 'Acesso não autorizado aos dados de outro usuário.'
            });
        }

        // 2. Verifica se o usuário existe no banco
        const usuarios = await db.getTable('usuarios');
        const usuarioExiste = usuarios.find(u => Number(u.id) === idUsuario);
        if (!usuarioExiste) {
            return res.status(404).json({
                sucesso: false,
                mensagem: 'Usuário não encontrado.'
            });
        }

        // 3. Rate limiting / Cooldown de 15 segundos para evitar chamadas repetitivas desnecessárias
        const cache = cacheOrientacaoIA.get(idUsuario);
        const agora = Date.now();
        const forcar = req.body?.forcar === true || req.query?.forcar === 'true';

        if (cache && !forcar && (agora - cache.timestamp) < 15000) {
            return res.json({
                sucesso: true,
                cached: true,
                mensagem_info: 'Orientação recente reutilizada para preservar recursos.',
                orientacao: cache.orientacao,
                data_geracao: cache.data_geracao
            });
        }

        // 4. Calcula desempenho do estudante através da fonte única de verdade
        const desempenho = await calcularDesempenhoUsuario(idUsuario);

        // 5. Se o estudante não tiver respondido nenhuma questão, retorna orientação inicial segura
        if (!desempenho || desempenho.total_questoes === 0) {
            const orientacaoInicial = {
                resumo: 'Identificamos que você ainda não registrou respostas no Aprova+. Como ainda não há dados de desempenho consolidados, comece resolvendo questões nas disciplinas do seu interesse.',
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

            return res.json({
                sucesso: true,
                sem_respostas: true,
                orientacao: orientacaoInicial,
                data_geracao: new Date().toISOString()
            });
        }

        // 6. Verifica configuração da chave GEMINI_API_KEY antes de realizar chamada externa
        const apiKey = obterGeminiApiKey();
        if (!apiKey || apiKey.trim() === '') {
            return res.status(503).json({
                sucesso: false,
                erro: 'CHAVE_NAO_CONFIGURADA',
                mensagem: 'A chave da API do Gemini (GEMINI_API_KEY) não está configurada no arquivo .env. As recomendações determinísticas do Aprova+ continuam operando normalmente.',
                recomendacoes_disponiveis: true
            });
        }

        // 7. Busca plano de estudo ativo do usuário (se houver) para extrair tempo semanal disponível
        const metas = await db.getTable('metas');
        const planoUsuario = metas.find(m => Number(m.usuario_id) === idUsuario);

        // 8. Agrega dados estritamente anônimos (sem nome, email, senha ou histórico bruto)
        const dadosParaIA = {
            total_questoes: desempenho.total_questoes,
            acertos: desempenho.acertos,
            erros: desempenho.erros,
            percentual_geral: desempenho.percentual,
            tem_dados_suficientes: desempenho.tem_dados_suficientes,
            disciplinas: (desempenho.disciplinas || []).map(d => ({
                id: d.id,
                nome: d.nome,
                total: d.total,
                acertos: d.acertos,
                percentual: d.percentual,
                classificacao: d.classificacao
            })),
            assuntos_avaliados: (desempenho.assuntos || []).map(a => ({
                id: a.id,
                nome: a.nome,
                disciplina_nome: a.disciplina_nome,
                total: a.total,
                acertos: a.acertos,
                erros: a.erros,
                percentual: a.percentual,
                classificacao: a.classificacao,
                confiabilidade: a.confiabilidade,
                rotulo_confiabilidade: a.rotulo_confiabilidade
            })),
            plano_estudos: planoUsuario ? {
                nome_plano: planoUsuario.nome_plano,
                horas_semana: planoUsuario.horas_semana
            } : null
        };

        // 9. Chamada ao Gemini com validação de resposta estruturada
        const orientacao = await gerarOrientacaoEstudo(dadosParaIA);

        // 10. Atualiza cache em memória
        const agoraIso = new Date().toISOString();
        cacheOrientacaoIA.set(idUsuario, {
            orientacao,
            timestamp: agora,
            data_geracao: agoraIso
        });

        res.json({
            sucesso: true,
            orientacao,
            data_geracao: agoraIso
        });

    } catch (erro) {
        console.error('ERRO AO GERAR ORIENTAÇÃO GEMINI:', erro.message || erro);

        const msgSanitizada = sanitizarMensagemErro(erro.message || 'Erro ao gerar orientação.');
        let statusHttp = 500;
        let codigoErro = 'ERRO_GEMINI';
        let msgAmigavel = 'O serviço de inteligência artificial está temporariamente indisponível. Tente novamente em alguns instantes.';

        if (erro.codigo === 'CHAVE_NAO_CONFIGURADA' || msgSanitizada.includes('GEMINI_API_KEY')) {
            statusHttp = 503;
            codigoErro = 'CHAVE_NAO_CONFIGURADA';
            msgAmigavel = 'A chave da API do Gemini não está configurada no servidor (.env).';
        } else if (erro.codigo === 'CHAVE_INVALIDA' || msgSanitizada.includes('API_KEY_INVALID') || msgSanitizada.includes('API key not valid')) {
            statusHttp = 503;
            codigoErro = 'CHAVE_INVALIDA';
            msgAmigavel = 'A chave da API do Gemini configurada é inválida.';
        } else if (msgSanitizada.includes('RESOURCE_EXHAUSTED') || msgSanitizada.includes('rate limit') || msgSanitizada.includes('429')) {
            statusHttp = 429;
            codigoErro = 'LIMITE_REQUISICOES';
            msgAmigavel = 'Limite de requisições do Gemini atingido temporariamente. Aguarde um momento e tente novamente.';
        } else if (msgSanitizada.includes('decodificar JSON') || msgSanitizada.includes('Formato inválido')) {
            statusHttp = 502;
            codigoErro = 'RESPOSTA_INVALIDA';
            msgAmigavel = 'Não foi possível validar a resposta da inteligência artificial de forma segura.';
        }

        res.status(statusHttp).json({
            sucesso: false,
            erro: codigoErro,
            mensagem: msgAmigavel,
            detalhe_seguro: msgSanitizada
        });
    }
}

async function buscarOrientacaoIACache(req, res) {
    try {
        const { usuario_id } = req.params;
        const idUsuario = Number(usuario_id);

        if (!idUsuario || isNaN(idUsuario)) {
            return res.status(400).json({
                sucesso: false,
                mensagem: 'ID de usuário inválido.'
            });
        }

        const authHeader = req.headers['x-usuario-id'];
        if (authHeader && Number(authHeader) !== idUsuario) {
            return res.status(403).json({
                sucesso: false,
                mensagem: 'Acesso não autorizado aos dados de outro usuário.'
            });
        }

        const cache = cacheOrientacaoIA.get(idUsuario);
        if (cache) {
            return res.json({
                sucesso: true,
                tem_cache: true,
                orientacao: cache.orientacao,
                data_geracao: cache.data_geracao
            });
        }

        return res.json({
            sucesso: true,
            tem_cache: false,
            orientacao: null
        });

    } catch (erro) {
        console.error('ERRO AO BUSCAR CACHE DE ORIENTAÇÃO:', erro);
        res.status(500).json({
            sucesso: false,
            mensagem: 'Erro ao consultar orientações salvas.'
        });
    }
}


// ==========================================
// GAMIFICAÇÃO — XP E NÍVEL
// ==========================================

async function buscarXpNivel(req, res) {
    try {
        const { usuario_id } = req.params;
        const idUsuario = Number(usuario_id);
        if (!idUsuario || isNaN(idUsuario)) {
            return res.status(400).json({ sucesso: false, mensagem: 'ID de usuário inválido.' });
        }
        const dados = await gamificacao.buscarXpUsuario(idUsuario);
        res.json({ sucesso: true, ...dados });
    } catch (err) {
        console.error('[buscarXpNivel]', err.message);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao buscar XP.' });
    }
}

async function concederXpEndpoint(req, res) {
    try {
        const { usuario_id, tipo, referencia_id } = req.body;
        const idUsuario = Number(usuario_id);
        if (!idUsuario || isNaN(idUsuario) || !tipo || !referencia_id) {
            return res.status(400).json({ sucesso: false, mensagem: 'Parâmetros inválidos.' });
        }
        // O valor de XP é determinado exclusivamente pelas regras internas do backend
        const resultado = await gamificacao.concederXp(idUsuario, String(tipo), String(referencia_id));
        const xpAtualizado = await gamificacao.buscarXpUsuario(idUsuario);
        res.json({
            sucesso: true,
            xp_concedido: resultado,
            xp_atual: xpAtualizado
        });
    } catch (err) {
        console.error('[concederXpEndpoint]', err.message);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao conceder XP.' });
    }
}

// ==========================================
// GAMIFICAÇÃO — MISSÕES
// ==========================================

async function buscarMissoes(req, res) {
    try {
        const { usuario_id } = req.params;
        const idUsuario = Number(usuario_id);
        if (!idUsuario || isNaN(idUsuario)) {
            return res.status(400).json({ sucesso: false, mensagem: 'ID de usuário inválido.' });
        }
        const dadosMissoes = await gamificacao.obterOuAtribuirMissoesUsuario(idUsuario);
        const xpDados = await gamificacao.buscarXpUsuario(idUsuario);
        res.json({
            sucesso: true,
            missoes_do_dia: dadosMissoes.missoes_do_dia,
            missoes_pendentes_anteriores: dadosMissoes.missoes_pendentes_anteriores,
            missoes_concluidas: dadosMissoes.missoes_concluidas,
            missoes: dadosMissoes.todas,
            xp: xpDados
        });
    } catch (err) {
        console.error('[buscarMissoes]', err.message);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao buscar missões.' });
    }
}

// ==========================================
// GAMIFICAÇÃO — CONQUISTAS
// ==========================================

async function buscarConquistas(req, res) {
    try {
        const { usuario_id } = req.params;
        const idUsuario = Number(usuario_id);
        if (!idUsuario || isNaN(idUsuario)) {
            return res.status(400).json({ sucesso: false, mensagem: 'ID de usuário inválido.' });
        }
        const conquistas = await gamificacao.buscarConquistasUsuario(idUsuario);
        const novas = await gamificacao.verificarConquistas(idUsuario);
        res.json({ sucesso: true, conquistas, novas_desbloqueadas: novas });
    } catch (err) {
        console.error('[buscarConquistas]', err.message);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao buscar conquistas.' });
    }
}

// ==========================================
// GAMIFICAÇÃO — FLASHCARDS
// ==========================================

async function buscarFlashcards(req, res) {
    try {
        const { usuario_id } = req.params;
        const idUsuario = Number(usuario_id);
        if (!idUsuario || isNaN(idUsuario)) {
            return res.status(400).json({ sucesso: false, mensagem: 'ID de usuário inválido.' });
        }
        const hoje = gamificacao.dataHojeSP();
        const todos = await db.getTable('flashcards');
        const meus = todos.filter(f => Number(f.usuario_id) === idUsuario);
        const paraRevisar = meus.filter(f => !f.proxima_revisao || f.proxima_revisao <= hoje);
        res.json({ sucesso: true, flashcards: meus, para_revisar: paraRevisar, total: meus.length, para_revisar_hoje: paraRevisar.length });
    } catch (err) {
        console.error('[buscarFlashcards]', err.message);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao buscar flashcards.' });
    }
}

async function criarFlashcard(req, res) {
    try {
        const { usuario_id, frente, verso, disciplina_id, assunto_id } = req.body;
        const idUsuario = Number(usuario_id);
        if (!idUsuario || !frente || !verso) {
            return res.status(400).json({ sucesso: false, mensagem: 'Campos obrigatórios: usuario_id, frente, verso.' });
        }
        const hoje = gamificacao.dataHojeSP();
        const novoFlashcard = {
            usuario_id: idUsuario,
            frente: String(frente).trim(),
            verso: String(verso).trim(),
            disciplina_id: disciplina_id ? Number(disciplina_id) : null,
            assunto_id: assunto_id ? Number(assunto_id) : null,
            criado_em: hoje,
            proxima_revisao: hoje,
            intervalo_dias: 1,
            facilidade: 2.5
        };
        const resultado = await db.insert('flashcards', novoFlashcard);
        res.json({ sucesso: true, flashcard: resultado.record });
    } catch (err) {
        console.error('[criarFlashcard]', err.message);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao criar flashcard.' });
    }
}

async function revisarFlashcard(req, res) {
    try {
        const { usuario_id, flashcard_id, resultado } = req.body;
        const idUsuario = Number(usuario_id);
        const idFlashcard = Number(flashcard_id);
        if (!idUsuario || !idFlashcard || !['facil', 'medio', 'dificil'].includes(resultado)) {
            return res.status(400).json({ sucesso: false, mensagem: 'Parâmetros inválidos. resultado deve ser facil, medio ou dificil.' });
        }

        const todos = await db.getTable('flashcards');
        const flashcard = todos.find(f => Number(f.id) === idFlashcard && Number(f.usuario_id) === idUsuario);
        if (!flashcard) {
            return res.status(404).json({ sucesso: false, mensagem: 'Flashcard não encontrado.' });
        }

        const novosIntervaloDias = gamificacao.calcularProximaRevisao(resultado, flashcard.intervalo_dias || 1);
        const novaProximaRevisao = gamificacao.dataProximaRevisao(novosIntervaloDias);

        await db.updateWhere('flashcards',
            f => Number(f.id) === idFlashcard,
            f => ({ ...f, proxima_revisao: novaProximaRevisao, intervalo_dias: novosIntervaloDias })
        );

        const hoje = gamificacao.dataHojeSP();
        await db.insert('flashcard_revisoes', {
            flashcard_id: idFlashcard,
            usuario_id: idUsuario,
            data: hoje,
            resultado
        });

        const refCard = `card_${idFlashcard}_${hoje}`;
        const xpRes = await gamificacao.concederXp(idUsuario, 'flashcard_revisado', refCard, 5);
        const progressoMissao = await gamificacao.registrarProgressoAtividade(idUsuario, 'flashcards_revisados', 1, refCard);
        const xpAtualizado = await gamificacao.buscarXpUsuario(idUsuario);

        res.json({
            sucesso: true,
            proxima_revisao: novaProximaRevisao,
            intervalo_dias: novosIntervaloDias,
            xp_concedido: xpRes,
            missoes_concluidas: progressoMissao.missoes_concluidas,
            novas_conquistas: progressoMissao.novas_conquistas,
            xp_atual: xpAtualizado
        });
    } catch (err) {
        console.error('[revisarFlashcard]', err.message);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao revisar flashcard.' });
    }
}

async function excluirFlashcard(req, res) {
    try {
        const { id } = req.params;
        const { usuario_id } = req.body;
        const idFlashcard = Number(id);
        const idUsuario = Number(usuario_id);
        if (!idFlashcard || !idUsuario) {
            return res.status(400).json({ sucesso: false, mensagem: 'ID inválido.' });
        }
        const resultado = await db.deleteWhere('flashcards',
            f => Number(f.id) === idFlashcard && Number(f.usuario_id) === idUsuario
        );
        if (resultado.affectedRows === 0) {
            return res.status(404).json({ sucesso: false, mensagem: 'Flashcard não encontrado.' });
        }
        res.json({ sucesso: true });
    } catch (err) {
        console.error('[excluirFlashcard]', err.message);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao excluir flashcard.' });
    }
}

// ==========================================
// GAMIFICAÇÃO — POMODORO
// ==========================================

async function buscarPomodoros(req, res) {
    try {
        const { usuario_id } = req.params;
        const idUsuario = Number(usuario_id);
        if (!idUsuario || isNaN(idUsuario)) {
            return res.status(400).json({ sucesso: false, mensagem: 'ID de usuário inválido.' });
        }
        const todas = await db.getTable('sessoes_pomodoro');
        const minhas = todas
            .filter(s => Number(s.usuario_id) === idUsuario)
            .sort((a, b) => (b.inicio || '').localeCompare(a.inicio || ''));
        const hoje = gamificacao.dataHojeSP();
        const sessõesHoje = minhas.filter(s => (s.inicio || '').startsWith(hoje) && s.concluida);
        res.json({ sucesso: true, sessoes: minhas, sessoes_hoje: sessõesHoje.length });
    } catch (err) {
        console.error('[buscarPomodoros]', err.message);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao buscar sessões Pomodoro.' });
    }
}

async function registrarPomodoro(req, res) {
    try {
        const { usuario_id, duracao_min, tipo, inicio, fim, concluida } = req.body;
        const idUsuario = Number(usuario_id);
        if (!idUsuario || !duracao_min) {
            return res.status(400).json({ sucesso: false, mensagem: 'Campos obrigatórios: usuario_id, duracao_min.' });
        }
        const novaSessao = {
            usuario_id: idUsuario,
            duracao_min: Number(duracao_min),
            tipo: tipo || 'foco',
            inicio: inicio || new Date().toISOString(),
            fim: fim || new Date().toISOString(),
            concluida: concluida !== false
        };
        const resultado = await db.insert('sessoes_pomodoro', novaSessao);
        let xpRes = { concedido: false, xp: 0 };
        let progressoMissao = { missoes_concluidas: [], novas_conquistas: [] };
        let xpAtualizado = null;

        if (novaSessao.concluida && novaSessao.tipo === 'foco') {
            xpRes = await gamificacao.concederXp(idUsuario, 'pomodoro_concluido', `pomodoro_${resultado.insertId}`, 15);
            progressoMissao = await gamificacao.registrarProgressoAtividade(idUsuario, 'pomodoros_concluidos', 1, `pomodoro_${resultado.insertId}`);
            xpAtualizado = await gamificacao.buscarXpUsuario(idUsuario);
        }

        res.json({
            sucesso: true,
            sessao: resultado.record,
            xp_concedido: xpRes,
            missoes_concluidas: progressoMissao.missoes_concluidas,
            novas_conquistas: progressoMissao.novas_conquistas,
            xp_atual: xpAtualizado
        });
    } catch (err) {
        console.error('[registrarPomodoro]', err.message);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao registrar sessão Pomodoro.' });
    }
}

// ==========================================
// GAMIFICAÇÃO — QUIZ
// ==========================================

async function buscarQuestoesQuiz(req, res) {
    try {
        const { disciplina_id, limite } = req.query;
        const max = Math.min(Number(limite) || 10, 20);
        const todasQuestoes = await db.getTable('questoes');
        let pool = todasQuestoes;
        if (disciplina_id) {
            const assuntos = await db.getTable('assuntos');
            const idsAssuntos = new Set(
                assuntos.filter(a => Number(a.disciplina_id) === Number(disciplina_id)).map(a => Number(a.id))
            );
            pool = todasQuestoes.filter(q => idsAssuntos.has(Number(q.assunto_id)));
        }
        if (pool.length === 0) {
            return res.json({ sucesso: true, questoes: [] });
        }
        const embaralhadas = pool.sort(() => Math.random() - 0.5).slice(0, max);
        const questoesSemResposta = embaralhadas.map(q => ({
            id: q.id,
            enunciado: q.enunciado,
            alternativas: q.alternativas,
            assunto_id: q.assunto_id,
            dificuldade: q.dificuldade
        }));
        res.json({ sucesso: true, questoes: questoesSemResposta, total: questoesSemResposta.length });
    } catch (err) {
        console.error('[buscarQuestoesQuiz]', err.message);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao buscar questões do quiz.' });
    }
}

async function registrarTentativaQuiz(req, res) {
    try {
        const { usuario_id, questao_id, resposta_escolhida } = req.body;
        const idUsuario = Number(usuario_id);
        const idQuestao = Number(questao_id);
        if (!idUsuario || !idQuestao || resposta_escolhida === undefined) {
            return res.status(400).json({ sucesso: false, mensagem: 'Parâmetros obrigatórios: usuario_id, questao_id, resposta_escolhida.' });
        }
        const questoes = await db.getTable('questoes');
        const questao = questoes.find(q => Number(q.id) === idQuestao);
        if (!questao) {
            return res.status(404).json({ sucesso: false, mensagem: 'Questão não encontrada.' });
        }
        const acertou = String(questao.resposta_correta).trim().toUpperCase() === String(resposta_escolhida).trim().toUpperCase();
        const hoje = gamificacao.dataHojeSP();
        const refId = `quiz_${idQuestao}_${idUsuario}_${hoje}`;
        let xpRes = { concedido: false, xp: 0 };
        let missoesConcluidas = [];
        let novasConquistas = [];

        await db.insert('quiz_tentativas', { usuario_id: idUsuario, questao_id: idQuestao, acertou, xp_concedido: acertou, data: hoje });

        // Avança missões de questões respondidas no quiz
        const progResp = await gamificacao.registrarProgressoAtividade(idUsuario, 'questoes_respondidas', 1, refId);
        missoesConcluidas.push(...progResp.missoes_concluidas);
        novasConquistas.push(...progResp.novas_conquistas);

        if (acertou) {
            xpRes = await gamificacao.concederXp(idUsuario, 'quiz_acerto', refId, 8);
            const progAcerto = await gamificacao.registrarProgressoAtividade(idUsuario, 'quiz_acertos', 1, refId);
            missoesConcluidas.push(...progAcerto.missoes_concluidas);
            novasConquistas.push(...progAcerto.novas_conquistas);
        }

        const xpAtualizado = await gamificacao.buscarXpUsuario(idUsuario);

        res.json({
            sucesso: true,
            acertou,
            explicacao: questao.explicacao || '',
            resposta_correta: questao.resposta_correta,
            xp_concedido: xpRes,
            missoes_concluidas: missoesConcluidas,
            novas_conquistas: novasConquistas,
            xp_atual: xpAtualizado
        });
    } catch (err) {
        console.error('[registrarTentativaQuiz]', err.message);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao registrar tentativa do quiz.' });
    }
}

module.exports = {
    cadastrar,
    login,
    listarDisciplinas,
    listarAssuntos,
    listarSubAssuntos,
    listarQuestoes,
    registrarResposta,
    buscarDesempenho,
    buscarEvolucao,
    buscarEvolucaoRedacoes,
    calcularEvolucaoUsuario,
    criarPlano,
    buscarPlanos,
    editarPlano,
    excluirPlano,
    aplicarPlanoAdaptativo,
    buscarPlanejamentoAdaptativo,
    calcularPlanejamentoAdaptativo,
    buscarRecomendacoes,
    calcularDesempenhoUsuario,
    gerarRecomendacoesDinamicas,
    enviarRedacao,
    buscarRedacoes,
    corrigirRedacao,
    enviarDuvida,
    buscarDuvidas,
    gerarOrientacaoIA,
    buscarOrientacaoIACache,
    // Gamificação
    buscarXpNivel,
    concederXpEndpoint,
    buscarMissoes,
    buscarConquistas,
    buscarFlashcards,
    criarFlashcard,
    revisarFlashcard,
    excluirFlashcard,
    buscarPomodoros,
    registrarPomodoro,
    buscarQuestoesQuiz,
    registrarTentativaQuiz,
};