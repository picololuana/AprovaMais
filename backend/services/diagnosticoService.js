// ============================================================
// diagnosticoService.js — Serviço de Diagnóstico Adaptativo
// Aprova+ | Preparatório ENEM e Vestibulares
// ============================================================

const db = require('./jsonDatabase');
const { chamarGemini, sanitizarMensagemErro, obterGeminiApiKey } = require('./gerarQuestoes');

// ============================================================
// 1. SELEÇÃO EQUILIBRADA DE 25 QUESTÕES VÁLIDAS
// ============================================================

/**
 * Seleciona exatamente 25 questões válidas do banco JSON
 * Distribuídas de forma equilibrada entre as 4 disciplinas objetivas:
 * - Matemática (6 questões)
 * - Ciências da Natureza (6 questões)
 * - Linguagens (7 questões)
 * - Ciências Humanas (6 questões)
 * Maximiza a diversidade de assuntos e equilibra níveis de dificuldade.
 */
async function selecionar25QuestoesValidas() {
    const dados = await db.readData();
    const questoes = dados.tables.questoes?.data || [];
    const assuntos = dados.tables.assuntos?.data || [];
    const disciplinas = dados.tables.disciplinas?.data || [];

    const mapAssuntos = new Map();
    assuntos.forEach(a => mapAssuntos.set(Number(a.id), a));

    const mapDisciplinas = new Map();
    disciplinas.forEach(d => mapDisciplinas.set(Number(d.id), d));

    // Validação estrita das questões existentes no banco
    const questoesValidas = questoes.filter(q => {
        const hasEnunciado = !!(q.enunciado && String(q.enunciado).trim().length > 5);
        const hasAlts = !!(q.alternativa_a && q.alternativa_b && q.alternativa_c && q.alternativa_d);
        const correta = q.resposta_correta ? String(q.resposta_correta).toUpperCase().trim() : '';
        const hasCorreta = ['A', 'B', 'C', 'D', 'E'].includes(correta);
        const ass = mapAssuntos.get(Number(q.assunto_id));
        return hasEnunciado && hasAlts && hasCorreta && !!ass;
    });

    if (questoesValidas.length < 25) {
        throw new Error(`Banco de questões insuficiente: apenas ${questoesValidas.length} questões válidas encontradas (mínimo exigido: 25).`);
    }

    // Agrupa por disciplina
    const porDisciplina = {
        1: [], // Matemática
        2: [], // Ciências da Natureza
        3: [], // Linguagens
        4: []  // Ciências Humanas
    };

    questoesValidas.forEach(q => {
        const ass = mapAssuntos.get(Number(q.assunto_id));
        const discId = Number(ass.disciplina_id);
        if (porDisciplina[discId]) {
            porDisciplina[discId].push(q);
        }
    });

    // Metas de distribuição equilibrada
    const metas = {
        1: 6, // Matemática
        2: 6, // Ciências da Natureza
        3: 7, // Linguagens
        4: 6  // Ciências Humanas
    };

    const selecionadas = [];
    const idsJaSelecionados = new Set();

    for (const [discIdStr, metaQtd] of Object.entries(metas)) {
        const discId = Number(discIdStr);
        const poolDisc = porDisciplina[discId] || [];

        if (poolDisc.length < metaQtd) {
            throw new Error(`Disciplina ID ${discId} (${mapDisciplinas.get(discId)?.nome || 'Desconhecida'}) possui apenas ${poolDisc.length} questões válidas, necessárias ${metaQtd}.`);
        }

        // Agrupa por assunto
        const porAssunto = new Map();
        poolDisc.forEach(q => {
            const aId = Number(q.assunto_id);
            if (!porAssunto.has(aId)) porAssunto.set(aId, []);
            porAssunto.get(aId).push(q);
        });

        // Embaralha questões dentro de cada assunto
        for (const qs of porAssunto.values()) {
            qs.sort(() => Math.random() - 0.5);
        }

        // Tenta obter uma distribuição de dificuldade: fácil, média, difícil
        const listaAssuntos = Array.from(porAssunto.keys()).sort(() => Math.random() - 0.5);
        const discEscolhidas = [];

        // Rodízio de assuntos com balanceamento de dificuldade
        let round = 0;
        while (discEscolhidas.length < metaQtd && round < 15) {
            for (const aId of listaAssuntos) {
                if (discEscolhidas.length >= metaQtd) break;
                const qs = porAssunto.get(aId);
                if (qs && qs.length > 0) {
                    // Tenta selecionar priorizando alternância de dificuldade
                    let qIndex = 0;
                    if (discEscolhidas.length % 3 === 0) {
                        const idxFacil = qs.findIndex(x => (x.dificuldade || '').toLowerCase() === 'facil');
                        if (idxFacil !== -1) qIndex = idxFacil;
                    } else if (discEscolhidas.length % 3 === 1) {
                        const idxMedio = qs.findIndex(x => (x.dificuldade || '').toLowerCase() === 'medio');
                        if (idxMedio !== -1) qIndex = idxMedio;
                    } else {
                        const idxDificil = qs.findIndex(x => (x.dificuldade || '').toLowerCase() === 'dificil');
                        if (idxDificil !== -1) qIndex = idxDificil;
                    }

                    const q = qs.splice(qIndex, 1)[0];
                    if (!idsJaSelecionados.has(q.id)) {
                        idsJaSelecionados.add(q.id);
                        discEscolhidas.push(q);
                    }
                }
            }
            round++;
        }

        // Se faltou alguma questão nesta disciplina por qualquer motivo, completa do pool
        if (discEscolhidas.length < metaQtd) {
            for (const q of poolDisc) {
                if (discEscolhidas.length >= metaQtd) break;
                if (!idsJaSelecionados.has(q.id)) {
                    idsJaSelecionados.add(q.id);
                    discEscolhidas.push(q);
                }
            }
        }

        selecionadas.push(...discEscolhidas);
    }

    if (selecionadas.length !== 25) {
        throw new Error(`Falha ao selecionar exatamente 25 questões (selecionadas: ${selecionadas.length}).`);
    }

    // Embaralha a ordem final das 25 questões para que o estudante veja uma sequência dinâmica e agradável
    selecionadas.sort(() => Math.random() - 0.5);

    return selecionadas;
}

// ============================================================
// 2. VERIFICAR STATUS DO DIAGNÓSTICO DO USUÁRIO
// ============================================================

async function verificarStatus(usuarioId) {
    const idUsuario = Number(usuarioId);
    if (!idUsuario || isNaN(idUsuario)) {
        throw new Error('ID de usuário inválido.');
    }

    const diagnosticos = await db.getTable('diagnosticos');
    const doUsuario = diagnosticos.filter(d => Number(d.usuario_id) === idUsuario);

    const concluidos = doUsuario
        .filter(d => d.status === 'concluido')
        .sort((a, b) => new Date(b.data_fim || b.data_inicio).getTime() - new Date(a.data_fim || a.data_inicio).getTime());

    const emAndamento = doUsuario
        .filter(d => d.status === 'em_andamento')
        .sort((a, b) => new Date(b.data_inicio).getTime() - new Date(a.data_inicio).getTime())[0] || null;

    return {
        usuario_id: idUsuario,
        precisa_diagnostico: concluidos.length === 0,
        tem_diagnostico_concluido: concluidos.length > 0,
        total_concluidos: concluidos.length,
        tem_em_andamento: !!emAndamento,
        diagnostico_em_andamento_id: emAndamento ? emAndamento.id : null,
        ultimo_diagnostico_id: concluidos.length > 0 ? concluidos[0].id : null,
        ultimo_resultado: concluidos.length > 0 ? concluidos[0].resultado : null
    };
}

// ============================================================
// 3. INICIAR OU RETOMAR TENTATIVA
// ============================================================

async function iniciarOuRetomar(usuarioId, opcoes = {}) {
    const idUsuario = Number(usuarioId);
    if (!idUsuario || isNaN(idUsuario)) {
        throw new Error('ID de usuário inválido.');
    }

    // Verifica se usuário existe
    const usuarios = await db.getTable('usuarios');
    const usuario = usuarios.find(u => Number(u.id) === idUsuario);
    if (!usuario) {
        const erro = new Error('Usuário não encontrado.');
        erro.status = 404;
        throw erro;
    }

    const diagnosticos = await db.getTable('diagnosticos');
    const doUsuario = diagnosticos.filter(d => Number(d.usuario_id) === idUsuario);

    // Se NÃO forçou novo e já existe tentativa em andamento, retorna a existente (retomada)
    if (!opcoes.forcar_novo) {
        const emAndamento = doUsuario.find(d => d.status === 'em_andamento');
        if (emAndamento) {
            return formatarTentativaParaFrontend(emAndamento, false);
        }
    }

    // Se forçou novo ou não tem em andamento:
    // Se havia alguma tentativa em andamento anterior ao forçar novo, encerramos/cancelamos ou criamos nova tentativa
    const totalTentativas = doUsuario.length;
    const numeroTentativa = totalTentativas + 1;

    // Seleciona 25 questões válidas
    const questoes25 = await selecionar25QuestoesValidas();
    const questoesIds = questoes25.map(q => q.id);

    const horasSemanais = Number(opcoes.horas_semana) || 15;

    const novoDiagnostico = {
        usuario_id: idUsuario,
        numero_tentativa: numeroTentativa,
        status: 'em_andamento',
        data_inicio: new Date().toISOString(),
        data_fim: null,
        horas_semana: horasSemanais,
        objetivo_estudante: usuario.objetivo || 'ENEM',
        questoes_ids: questoesIds,
        respostas: {}, // chave: questao_id (string ou num) -> { alternativa_selecionada, data_resposta }
        resultado: null,
        plano: null
    };

    const inserido = await db.insert('diagnosticos', novoDiagnostico);
    const diagCriado = { id: inserido.insertId, ...novoDiagnostico };

    return formatarTentativaParaFrontend(diagCriado, false);
}

// ============================================================
// 4. OBTER DETALHES DE UMA TENTATIVA (COM VALIDAÇÃO DE PROPRIEDADE)
// ============================================================

async function obterDiagnostico(diagnosticoId, usuarioId) {
    const idDiag = Number(diagnosticoId);
    const idUsuario = Number(usuarioId);

    if (!idDiag || isNaN(idDiag) || !idUsuario || isNaN(idUsuario)) {
        throw new Error('Parâmetros inválidos.');
    }

    const diagnosticos = await db.getTable('diagnosticos');
    const diag = diagnosticos.find(d => Number(d.id) === idDiag);

    if (!diag) {
        const erro = new Error('Diagnóstico não encontrado.');
        erro.status = 404;
        throw erro;
    }

    // Validação estrita de propriedade
    if (Number(diag.usuario_id) !== idUsuario) {
        const erro = new Error('Acesso negado: este diagnóstico pertence a outro usuário.');
        erro.status = 403;
        throw erro;
    }

    const estaConcluido = diag.status === 'concluido';
    return formatarTentativaParaFrontend(diag, estaConcluido);
}

// ============================================================
// 5. REGISTRAR RESPOSTA INDIVIDUAL (AUTOSAVE)
// ============================================================

async function registrarResposta(diagnosticoId, usuarioId, questaoId, alternativa) {
    const idDiag = Number(diagnosticoId);
    const idUsuario = Number(usuarioId);
    const idQuestao = Number(questaoId);

    if (!idDiag || !idUsuario || !idQuestao) {
        throw new Error('Parâmetros obrigatórios ausentes.');
    }

    const altLimpa = String(alternativa || '').trim().toUpperCase();
    if (!['A', 'B', 'C', 'D', 'E'].includes(altLimpa)) {
        throw new Error('Alternativa inválida. Deve ser A, B, C, D ou E.');
    }

    return await db.transaction(async (database) => {
        const diagnosticos = database.tables.diagnosticos?.data || [];
        const diag = diagnosticos.find(d => Number(d.id) === idDiag);

        if (!diag) {
            const erro = new Error('Diagnóstico não encontrado.');
            erro.status = 404;
            throw erro;
        }

        if (Number(diag.usuario_id) !== idUsuario) {
            const erro = new Error('Acesso negado: propriedade não confere.');
            erro.status = 403;
            throw erro;
        }

        if (diag.status === 'concluido') {
            const erro = new Error('Este diagnóstico já foi concluído e não aceita mais alterações.');
            erro.status = 400;
            throw erro;
        }

        const pertence = (diag.questoes_ids || []).map(Number).includes(idQuestao);
        if (!pertence) {
            const erro = new Error('Esta questão não pertence a esta tentativa de diagnóstico.');
            erro.status = 400;
            throw erro;
        }

        if (!diag.respostas) {
            diag.respostas = {};
        }

        diag.respostas[String(idQuestao)] = {
            questao_id: idQuestao,
            alternativa_selecionada: altLimpa,
            data_resposta: new Date().toISOString()
        };

        const totalRespondidas = Object.keys(diag.respostas).length;

        return {
            sucesso: true,
            questao_id: idQuestao,
            alternativa_salva: altLimpa,
            total_respondidas: totalRespondidas,
            total_questoes: (diag.questoes_ids || []).length
        };
    });
}

// ============================================================
// 6. CONCLUIR DIAGNÓSTICO, CALCULAR RESULTADO E GERAR PLANO
// ============================================================

async function concluirDiagnostico(diagnosticoId, usuarioId, opcoes = {}) {
    const idDiag = Number(diagnosticoId);
    const idUsuario = Number(usuarioId);

    if (!idDiag || !idUsuario) {
        throw new Error('Parâmetros inválidos.');
    }

    const diagnosticos = await db.getTable('diagnosticos');
    const diag = diagnosticos.find(d => Number(d.id) === idDiag);

    if (!diag) {
        const erro = new Error('Diagnóstico não encontrado.');
        erro.status = 404;
        throw erro;
    }

    if (Number(diag.usuario_id) !== idUsuario) {
        const erro = new Error('Acesso negado: este diagnóstico não pertence a este usuário.');
        erro.status = 403;
        throw erro;
    }

    // Se já estiver concluído, retorna o resultado salvo sem duplicar plano
    if (diag.status === 'concluido' && diag.resultado) {
        return {
            sucesso: true,
            mensagem: 'Diagnóstico já havia sido concluído com sucesso.',
            ja_concluido: true,
            diagnostico: await formatarTentativaParaFrontend(diag, true)
        };
    }

    const questoesIds = (diag.questoes_ids || []).map(Number);
    if (questoesIds.length !== 25) {
        throw new Error(`Tentativa inválida: contém ${questoesIds.length} questões (esperado: 25).`);
    }

    const respostasMap = diag.respostas || {};
    const questoesNaoRespondidas = questoesIds.filter(qId => !respostasMap[String(qId)] || !respostasMap[String(qId)].alternativa_selecionada);

    if (questoesNaoRespondidas.length > 0) {
        const erro = new Error(`Você precisa responder todas as 25 questões antes de concluir. Faltam ${questoesNaoRespondidas.length} questão(ões).`);
        erro.status = 400;
        erro.faltando = questoesNaoRespondidas;
        throw erro;
    }

    // Carrega tabelas de apoio
    const todasQuestoes = await db.getTable('questoes');
    const todosAssuntos = await db.getTable('assuntos');
    const todasDisciplinas = await db.getTable('disciplinas');
    const usuarios = await db.getTable('usuarios');
    const usuario = usuarios.find(u => Number(u.id) === idUsuario) || {};

    const mapQuestoes = new Map();
    todasQuestoes.forEach(q => mapQuestoes.set(Number(q.id), q));

    const mapAssuntos = new Map();
    todosAssuntos.forEach(a => mapAssuntos.set(Number(a.id), a));

    const mapDisciplinas = new Map();
    todasDisciplinas.forEach(d => mapDisciplinas.set(Number(d.id), d));

    // CÁLCULO RIGOROSO DO DESEMPENHO NO BACKEND
    let acertos = 0;
    let erros = 0;
    const disciplinasMap = new Map();
    const assuntosMap = new Map();
    const detalhesRespostas = [];

    questoesIds.forEach(qId => {
        const questao = mapQuestoes.get(qId);
        if (!questao) return;

        const resp = respostasMap[String(qId)];
        const altSelecionada = (resp?.alternativa_selecionada || '').toUpperCase().trim();
        const gabarito = (questao.resposta_correta || '').toUpperCase().trim();
        const acertou = altSelecionada === gabarito;

        if (acertou) acertos++;
        else erros++;

        const ass = mapAssuntos.get(Number(questao.assunto_id));
        const assId = ass ? Number(ass.id) : 0;
        const assNome = ass ? ass.nome : 'Geral';
        const discId = ass ? Number(ass.disciplina_id) : 0;
        const disc = mapDisciplinas.get(discId);
        const discNome = disc ? disc.nome : 'Geral';

        // Acumula por Disciplina
        if (!disciplinasMap.has(discId)) {
            disciplinasMap.set(discId, {
                id: discId,
                nome: discNome,
                total: 0,
                acertos: 0,
                erros: 0
            });
        }
        const dObj = disciplinasMap.get(discId);
        dObj.total++;
        if (acertou) dObj.acertos++;
        else dObj.erros++;

        // Acumula por Assunto
        if (!assuntosMap.has(assId)) {
            assuntosMap.set(assId, {
                id: assId,
                nome: assNome,
                disciplina_id: discId,
                disciplina_nome: discNome,
                total: 0,
                acertos: 0,
                erros: 0
            });
        }
        const aObj = assuntosMap.get(assId);
        aObj.total++;
        if (acertou) aObj.acertos++;
        else aObj.erros++;

        detalhesRespostas.push({
            questao_id: qId,
            enunciado: questao.enunciado,
            disciplina_id: discId,
            disciplina_nome: discNome,
            assunto_id: assId,
            assunto_nome: assNome,
            alternativa_selecionada: altSelecionada,
            resposta_correta: gabarito,
            acertou,
            explicacao: questao.explicacao || '',
            dificuldade: questao.dificuldade || 'medio'
        });
    });

    const totalQuestoes = acertos + erros;
    const percentualGeral = Math.round((acertos / totalQuestoes) * 100);

    // Formata Disciplinas
    const listaDisciplinas = Array.from(disciplinasMap.values()).map(d => {
        const perc = Math.round((d.acertos / d.total) * 100);
        let classificacao = 'Desenvolvimento';
        let nivel = 'desenvolvimento';
        if (perc >= 80) {
            classificacao = 'Domínio Consolidado';
            nivel = 'dominio';
        } else if (perc < 50) {
            classificacao = 'Atenção Necessária';
            nivel = 'critico';
        } else if (perc < 65) {
            classificacao = 'Reforço Recomendado';
            nivel = 'reforco';
        }
        return {
            ...d,
            percentual: perc,
            classificacao,
            nivel
        };
    }).sort((a, b) => b.percentual - a.percentual);

    // Formata Assuntos
    const listaAssuntos = Array.from(assuntosMap.values()).map(a => {
        const perc = Math.round((a.acertos / a.total) * 100);
        let classificacao = 'Em Desenvolvimento';
        let nivel = 'desenvolvimento';
        if (perc >= 80) {
            classificacao = 'Ponto Forte';
            nivel = 'dominio';
        } else if (perc < 50) {
            classificacao = 'Necessita Atenção';
            nivel = 'critico';
        } else if (perc < 65) {
            classificacao = 'Reforço';
            nivel = 'reforco';
        }
        return {
            ...a,
            percentual: perc,
            classificacao,
            nivel,
            // Aviso pedagógico obrigatório sobre tamanho amostral por assunto
            confiabilidade: a.total >= 3 ? 'confiavel' : 'inicial',
            observacao_amostral: a.total < 3 ? 'Amostra diagnóstica inicial. Indica tendência pedagógica, devendo ser consolidada com mais exercícios.' : null
        };
    });

    // Destaques pedagógicos
    const pontosFortes = listaAssuntos
        .filter(a => a.percentual >= 70)
        .sort((a, b) => b.percentual - a.percentual || b.total - a.total);

    const pontosAtencao = listaAssuntos
        .filter(a => a.percentual < 60)
        .sort((a, b) => a.percentual - b.percentual || b.erros - a.erros);

    const resultadoCalculado = {
        total_questoes: totalQuestoes,
        acertos,
        erros,
        percentual: percentualGeral,
        data_calculo: new Date().toISOString(),
        disciplinas: listaDisciplinas,
        assuntos: listaAssuntos,
        pontos_fortes: pontosFortes,
        pontos_atencao: pontosAtencao,
        disciplina_maior_dominio: listaDisciplinas[0] || null,
        disciplina_maior_dificuldade: [...listaDisciplinas].reverse()[0] || null
    };

    // HORAS SEMANAIS INFORMADAS OU PREDEFINIDAS
    const horasSemanaisFinal = Number(opcoes.horas_semana) || Number(diag.horas_semana) || 15;
    const objetivoEstudante = opcoes.objetivo || diag.objetivo_estudante || usuario.objetivo || 'ENEM';

    // GERAÇÃO DO PLANO PERSONALIZADO (IA GEMINI COM FALLBACK ALGORÍTMICO)
    const planoGerado = await gerarPlanoDiagnosticoComFallback({
        resultado: resultadoCalculado,
        horas_semanais: horasSemanaisFinal,
        objetivo: objetivoEstudante,
        numero_tentativa: diag.numero_tentativa
    });

    const dataConclusao = new Date().toISOString();

    // PERSISTÊNCIA ATÔMICA DA CONCLUSÃO + SINCRONIZAÇÃO COM PLANEJAMENTO (TABELA METAS)
    await db.transaction(async (database) => {
        const diagTable = database.tables.diagnosticos;
        if (diagTable && Array.isArray(diagTable.data)) {
            const index = diagTable.data.findIndex(d => Number(d.id) === idDiag);
            if (index !== -1) {
                diagTable.data[index].status = 'concluido';
                diagTable.data[index].data_fim = dataConclusao;
                diagTable.data[index].horas_semana = horasSemanaisFinal;
                diagTable.data[index].resultado = resultadoCalculado;
                diagTable.data[index].plano = planoGerado;
            }
        }

        // Tabela planos_diagnostico (coleção estruturada persistente)
        if (!database.tables.planos_diagnostico) {
            database.tables.planos_diagnostico = { columns: {}, data: [] };
        }
        const planosDiagTable = database.tables.planos_diagnostico;
        const planoId = db.getNextId(planosDiagTable.data);
        planosDiagTable.data.push({
            id: planoId,
            usuario_id: idUsuario,
            diagnostico_id: idDiag,
            nome_plano: `Plano Diagnóstico #${diag.numero_tentativa} - ${objetivoEstudante}`,
            conteudo_estruturado: planoGerado,
            data_criacao: dataConclusao,
            estado: 'ativo'
        });

        // SINCRONIZAÇÃO DIRETA COM A TABELA METAS (Módulo Planejamento existente)
        // Isso garante que o plano do diagnóstico apareça instantaneamente em planejamento.html!
        if (!database.tables.metas) {
            database.tables.metas = { columns: {}, foreign_keys: [], data: [] };
        }
        const metasTable = database.tables.metas;
        const nomePlanoMetas = `Plano Diagnóstico #${diag.numero_tentativa}`;

        // Remove metas anteriores com este mesmo nome caso tenha havido tentativa de conclusão repetida
        metasTable.data = metasTable.data.filter(
            m => !(Number(m.usuario_id) === idUsuario && m.nome_plano === nomePlanoMetas)
        );

        // Define período de 90 dias para a rotina do plano
        const dataInicioStr = dataConclusao.split('T')[0];
        const dataFimObj = new Date();
        dataFimObj.setDate(dataFimObj.getDate() + 90);
        const dataFimStr = dataFimObj.toISOString().split('T')[0];

        // Mapeia disciplinas recomendadas no plano para salvar na tabela metas
        const disciplinasPlano = (planoGerado.distribuicao_tempo || []).length > 0
            ? planoGerado.distribuicao_tempo
            : listaDisciplinas;

        for (const itemDisc of disciplinasPlano) {
            // Localiza disciplina pelo nome
            const discObj = todasDisciplinas.find(
                d => (d.nome || '').toLowerCase().trim() === (itemDisc.disciplina || itemDisc.nome || '').toLowerCase().trim()
            );
            const discId = discObj ? Number(discObj.id) : 1;
            const horasDisc = Number(itemDisc.horas_semana) || Math.round(horasSemanaisFinal / 4) || 3;

            const nextMetaId = db.getNextId(metasTable.data);
            metasTable.data.push({
                id: nextMetaId,
                usuario_id: idUsuario,
                nome_plano: nomePlanoMetas,
                disciplina_id: discId,
                horas_semana: horasDisc,
                data_inicio: dataInicioStr,
                data_fim: dataFimStr,
                status: 'ativa'
            });
        }
    });

    const diagAtualizado = {
        ...diag,
        status: 'concluido',
        data_fim: dataConclusao,
        horas_semana: horasSemanaisFinal,
        resultado: resultadoCalculado,
        plano: planoGerado
    };

    return {
        sucesso: true,
        mensagem: 'Diagnóstico concluído com sucesso e plano pedagógico gerado!',
        diagnostico: await formatarTentativaParaFrontend(diagAtualizado, true)
    };
}

// ============================================================
// 7. HISTÓRICO DE TENTATIVAS E COMPARAÇÃO
// ============================================================

async function buscarHistorico(usuarioId) {
    const idUsuario = Number(usuarioId);
    if (!idUsuario || isNaN(idUsuario)) {
        throw new Error('ID de usuário inválido.');
    }

    const diagnosticos = await db.getTable('diagnosticos');
    const doUsuario = diagnosticos
        .filter(d => Number(d.usuario_id) === idUsuario && d.status === 'concluido')
        .sort((a, b) => new Date(b.data_fim || b.data_inicio).getTime() - new Date(a.data_fim || a.data_inicio).getTime());

    const historicoFormatado = doUsuario.map(d => ({
        id: d.id,
        numero_tentativa: d.numero_tentativa,
        data_inicio: d.data_inicio,
        data_fim: d.data_fim,
        horas_semana: d.horas_semana,
        objetivo_estudante: d.objetivo_estudante,
        total_questoes: d.resultado?.total_questoes || 25,
        acertos: d.resultado?.acertos || 0,
        erros: d.resultado?.erros || 0,
        percentual: d.resultado?.percentual || 0,
        principais_dificuldades: (d.resultado?.pontos_atencao || []).slice(0, 3).map(p => ({
            assunto: p.nome,
            disciplina: p.disciplina_nome,
            percentual: p.percentual
        })),
        principais_pontos_fortes: (d.resultado?.pontos_fortes || []).slice(0, 3).map(p => ({
            assunto: p.nome,
            disciplina: p.disciplina_nome,
            percentual: p.percentual
        })),
        gerado_por_ia: !!d.plano?.gerado_por_ia,
        tem_plano: !!d.plano
    }));

    // Se houver 2 ou mais tentativas, gera automaticamente comparação entre a primeira e a última
    let comparacaoPadrao = null;
    if (doUsuario.length >= 2) {
        const primeira = [...doUsuario].sort((a, b) => a.numero_tentativa - b.numero_tentativa)[0];
        const ultima = doUsuario[0];
        comparacaoPadrao = calcularComparacaoTentativas(primeira, ultima);
    }

    return {
        sucesso: true,
        usuario_id: idUsuario,
        total_tentativas: doUsuario.length,
        pode_comparar: doUsuario.length >= 2,
        historico: historicoFormatado,
        comparacao_padrao: comparacaoPadrao
    };
}

/**
 * Compara rigorosamente duas tentativas específicas de um estudante
 * Avalia somente disciplinas e conteúdos avaliados em ambas
 */
function calcularComparacaoTentativas(tentativaA, tentativaB) {
    if (!tentativaA?.resultado || !tentativaB?.resultado) {
        return null;
    }

    const tA = tentativaA.numero_tentativa <= tentativaB.numero_tentativa ? tentativaA : tentativaB;
    const tB = tentativaA.numero_tentativa <= tentativaB.numero_tentativa ? tentativaB : tentativaA;

    const resA = tA.resultado;
    const resB = tB.resultado;

    const deltaPercentualGeral = (resB.percentual || 0) - (resA.percentual || 0);

    // Comparação por Disciplina
    const discMapA = new Map();
    (resA.disciplinas || []).forEach(d => discMapA.set(Number(d.id), d));

    const disciplinasComparadas = (resB.disciplinas || []).map(dB => {
        const dA = discMapA.get(Number(dB.id));
        if (!dA) return null;

        const delta = dB.percentual - dA.percentual;
        let tendencia = 'estavel';
        if (delta > 3) tendencia = 'melhoria';
        else if (delta < -3) tendencia = 'queda';

        return {
            id: dB.id,
            nome: dB.nome,
            tentativa_anterior_percentual: dA.percentual,
            tentativa_atual_percentual: dB.percentual,
            delta_pp: delta,
            tendencia,
            acertos_anterior: dA.acertos,
            acertos_atual: dB.acertos,
            total_avaliado_atual: dB.total
        };
    }).filter(Boolean);

    // Comparação por Assunto (apenas assuntos presentes em ambas as avaliações!)
    const assMapA = new Map();
    (resA.assuntos || []).forEach(a => assMapA.set(Number(a.id), a));

    const assuntosComparados = [];
    (resB.assuntos || []).forEach(aB => {
        const aA = assMapA.get(Number(aB.id));
        if (aA) {
            const delta = aB.percentual - aA.percentual;
            let tendencia = 'estavel';
            if (delta > 5) tendencia = 'melhoria';
            else if (delta < -5) tendencia = 'queda';

            assuntosComparados.push({
                id: aB.id,
                nome: aB.nome,
                disciplina_nome: aB.disciplina_nome,
                anterior_percentual: aA.percentual,
                atual_percentual: aB.percentual,
                delta_pp: delta,
                tendencia,
                // Nota de cautela amostral
                amostra_cautela: true,
                observacao: 'Indicador pedagógico baseado nas questões avaliadas em cada aplicação.'
            });
        }
    });

    return {
        tentativa_base: {
            id: tA.id,
            numero: tA.numero_tentativa,
            data: tA.data_fim || tA.data_inicio,
            percentual: resA.percentual,
            acertos: resA.acertos,
            total: resA.total_questoes
        },
        tentativa_comparada: {
            id: tB.id,
            numero: tB.numero_tentativa,
            data: tB.data_fim || tB.data_inicio,
            percentual: resB.percentual,
            acertos: resB.acertos,
            total: resB.total_questoes
        },
        delta_geral_pp: deltaPercentualGeral,
        evolucao_geral: deltaPercentualGeral > 0 ? 'crescimento' : deltaPercentualGeral < 0 ? 'atencao' : 'estavel',
        disciplinas: disciplinasComparadas,
        assuntos_comuns: assuntosComparados,
        resumo_texto: deltaPercentualGeral > 0
            ? `Evolução positiva de +${deltaPercentualGeral} pontos percentuais entre a Tentativa #${tA.numero_tentativa} e a #${tB.numero_tentativa}.`
            : deltaPercentualGeral < 0
            ? `Redução de ${Math.abs(deltaPercentualGeral)} pontos percentuais observada. Recomenda-se focar na revisão dos conteúdos críticos.`
            : `Desempenho geral consistente e estável entre as avaliações.`
    };
}

// ============================================================
// 8. INTEGRAÇÃO COM IA GEMINI E FALLBACK ROBUSTO
// ============================================================

/**
 * Gera proposta estruturada de plano de estudos via Gemini
 * Se o serviço estiver indisponível ou falhar, ativa fallback algorítmico sem perder o diagnóstico.
 */
async function gerarPlanoDiagnosticoComFallback(contexto) {
    const { resultado, horas_semanais, objetivo, numero_tentativa } = contexto;

    try {
        const apiKey = obterGeminiApiKey();
        if (!apiKey || !apiKey.trim()) {
            console.warn('[diagnosticoService] GEMINI_API_KEY não configurada. Ativando plano algorítmico determinístico.');
            return gerarPlanoAlgoritmico(contexto, 'Chave de API do Gemini não configurada.');
        }

        const prompt = montarPromptIA(resultado, horas_semanais, objetivo);
        console.log(`[diagnosticoService] Solicitando plano personalizado de estudos ao Gemini para tentativa #${numero_tentativa}...`);

        const respostaTexto = await chamarGemini(prompt, {
            generationConfig: {
                temperature: 0.3,
                maxOutputTokens: 2048
            }
        });

        // Limpa possíveis marcadores Markdown
        const limpo = respostaTexto.trim()
            .replace(/^```json\s*/i, '').replace(/\s*```$/i, '')
            .replace(/^```\s*/i, '').replace(/\s*```$/i, '');

        const planoJson = JSON.parse(limpo);

        // Validação estrita do schema do plano
        if (!planoJson.objetivo_plano || !Array.isArray(planoJson.disciplinas_prioritarias) || !Array.isArray(planoJson.distribuicao_tempo)) {
            throw new Error('Formato da resposta do Gemini não atende ao schema esperado.');
        }

        return {
            gerado_por_ia: true,
            modelo_ia: 'Google Gemini',
            data_geracao: new Date().toISOString(),
            objetivo_plano: String(planoJson.objetivo_plano),
            disciplinas_prioritarias: planoJson.disciplinas_prioritarias,
            assuntos_prioritarios: Array.isArray(planoJson.assuntos_prioritarios) ? planoJson.assuntos_prioritarios : [],
            ordem_sugerida_estudo: Array.isArray(planoJson.ordem_sugerida_estudo) ? planoJson.ordem_sugerida_estudo : [],
            distribuicao_tempo: planoJson.distribuicao_tempo,
            atividades_recomendadas: Array.isArray(planoJson.atividades_recomendadas) ? planoJson.atividades_recomendadas : [],
            sugestoes_revisao: Array.isArray(planoJson.sugestoes_revisao) ? planoJson.sugestoes_revisao : [],
            justificativa_prioridades: String(planoJson.justificativa_prioridades || '')
        };

    } catch (erro) {
        const msgSanitizada = sanitizarMensagemErro(erro.message || String(erro));
        console.error('[diagnosticoService] Falha na integração com IA (Gemini):', msgSanitizada);

        // Fallback robusto garantido: nunca falha nem apaga o diagnóstico
        return gerarPlanoAlgoritmico(contexto, msgSanitizada);
    }
}

/**
 * Monta o prompt sanitizado para o Gemini (sem dados pessoais sensíveis)
 */
function montarPromptIA(resultado, horasSemanais, objetivo) {
    const disciplinasTexto = (resultado.disciplinas || [])
        .map(d => `- ${d.nome}: ${d.percentual}% de aproveitamento (${d.acertos} acertos em ${d.total} questões). Classificação: ${d.classificacao}.`)
        .join('\n');

    const atencaoTexto = (resultado.pontos_atencao || []).slice(0, 5)
        .map(p => `- ${p.nome} (${p.disciplina_nome}): ${p.percentual}% de aproveitamento.`)
        .join('\n') || '- Nenhum ponto crítico severo identificado.';

    const fortesTexto = (resultado.pontos_fortes || []).slice(0, 5)
        .map(p => `- ${p.nome} (${p.disciplina_nome}): ${p.percentual}% de aproveitamento.`)
        .join('\n') || '- Desempenho em consolidação.';

    return `Atue como coordenador pedagógico sênior especialista na preparação para o ENEM e vestibulares.
Com base nos resultados REAIS do diagnóstico inicial de 25 questões do estudante, elabore uma proposta estruturada de plano de estudos.

DADOS CALCULADOS DO DIAGNÓSTICO (NÃO INVENTE NEM ALTERE NENHUM NÚMERO):
- Objetivo do estudante: ${objetivo}
- Carga horária semanal disponível informada: ${horasSemanais} horas
- Aproveitamento geral consolidado: ${resultado.percentual}% (${resultado.acertos} acertos de ${resultado.total_questoes} questões)
- Desempenho por disciplina:
${disciplinasTexto}
- Assuntos que necessitam de reforço imediato (menor rendimento):
${atencaoTexto}
- Assuntos com melhor domínio inicial (pontos fortes):
${fortesTexto}

DIRETRIZES OBRIGATÓRIAS:
1. Priorize os conteúdos em que o aluno apresentou menor aproveitamento, sem abandonar a manutenção dos pontos fortes.
2. A soma das horas na "distribuicao_tempo" DEVE totalizar exatamente ${horasSemanais} horas semanais.
3. Responda ESTRITAMENTE em formato JSON puro, sem textos introdutórios ou finais.

SCHEMA JSON OBRIGATÓRIO:
{
  "objetivo_plano": "Texto claro com o objetivo estratégico do plano",
  "disciplinas_prioritarias": [
    { "nome": "Nome da disciplina", "motivo": "Por que é prioritária", "horas_semana": 6 }
  ],
  "assuntos_prioritarios": [
    { "nome": "Nome do assunto", "disciplina": "Nome da disciplina", "motivo": "Justificativa", "ordem_sugerida": 1 }
  ],
  "ordem_sugerida_estudo": [
    "Passo 1: ...",
    "Passo 2: ..."
  ],
  "distribuicao_tempo": [
    { "disciplina": "Nome da disciplina", "horas_semana": 6, "foco": "Breve foco de estudo" }
  ],
  "atividades_recomendadas": [
    "Recomendação 1...",
    "Recomendação 2..."
  ],
  "sugestoes_revisao": [
    "Sugestão 1...",
    "Sugestão 2..."
  ],
  "justificativa_prioridades": "Justificativa pedagógica sintetizada das prioridades definidas"
}`;
}

/**
 * Fallback determinístico calculado pelo backend caso o Gemini esteja temporariamente indisponível
 */
function gerarPlanoAlgoritmico(contexto, motivoIndisponibilidade) {
    const { resultado, horas_semanais, objetivo, numero_tentativa } = contexto;
    const disciplinas = resultado.disciplinas || [];

    // Ordena disciplinas pela maior necessidade de reforço (menor percentual)
    const ordenadasPorNecessidade = [...disciplinas].sort((a, b) => a.percentual - b.percentual);

    // Distribui as horas disponíveis proporcionalmente à necessidade de reforço
    // Disciplinas com menor percentual recebem mais peso
    const pesos = ordenadasPorNecessidade.map(d => {
        const perc = d.percentual;
        return perc < 50 ? 4 : perc < 70 ? 3 : 2;
    });
    const somaPesos = pesos.reduce((acc, p) => acc + p, 0);

    let horasRestantes = horas_semanais;
    const distribuicaoTempo = ordenadasPorNecessidade.map((d, idx) => {
        let horas = Math.round((pesos[idx] / somaPesos) * horas_semanais);
        if (horas < 1) horas = 1;
        return {
            disciplina: d.nome,
            horas_semana: horas,
            foco: d.percentual < 60
                ? 'Revisão intensiva de teoria e resolução de questões de nível fácil e médio.'
                : 'Resolução de questões para fixação e manutenção do bom rendimento.'
        };
    });

    // Ajusta arredondamento para bater exatamente com horas_semanais
    const somaAtual = distribuicaoTempo.reduce((acc, item) => acc + item.horas_semana, 0);
    const diferenca = horas_semanais - somaAtual;
    if (distribuicaoTempo.length > 0 && diferenca !== 0) {
        distribuicaoTempo[0].horas_semana += diferenca;
    }

    const assuntosAtencao = resultado.pontos_atencao || [];
    const assuntosPrioritarios = assuntosAtencao.slice(0, 5).map((a, i) => ({
        nome: a.nome,
        disciplina: a.disciplina_nome,
        motivo: `Aproveitamento de ${a.percentual}% no diagnóstico inicial.`,
        ordem_sugerida: i + 1
    }));

    return {
        gerado_por_ia: false,
        aviso_ia: 'A personalização por IA está temporariamente indisponível. Plano gerado com análise algorítmica direta do Aprova+.',
        detalhe_indisponibilidade: motivoIndisponibilidade,
        data_geracao: new Date().toISOString(),
        objetivo_plano: `Plano Estratégico Inicial para ${objetivo} — Foco em superação das lacunas identificadas`,
        disciplinas_prioritarias: ordenadasPorNecessidade.slice(0, 2).map(d => ({
            nome: d.nome,
            motivo: `Aproveitamento inicial de ${d.percentual}%. Maior margem para ganho de pontos no vestibular.`,
            horas_semana: distribuicaoTempo.find(item => item.disciplina === d.nome)?.horas_semana || 4
        })),
        assuntos_prioritarios: assuntosPrioritarios,
        ordem_sugerida_estudo: [
            '1. Inicie pelos assuntos com aproveitamento inferior a 50%, reconstruindo os conceitos fundamentais.',
            '2. Resolva baterias de 10 a 15 questões guiadas para cada conteúdo estudado.',
            '3. Reserve sessões de manutenção semanal para os conteúdos em que você já possui bom domínio.',
            '4. Acompanhe sua evolução na aba Planejamento e Desempenho.'
        ],
        distribuicao_tempo: distribuicaoTempo,
        atividades_recomendadas: [
            'Resolução de questões com foco em correção de erros detalhada.',
            'Elaboração de resumos conceituais e fichamentos para fórmulas e regras.',
            'Simulados periódicos para aprimorar o gerenciamento de tempo de prova.'
        ],
        sugestoes_revisao: [
            'Revisão semanal dos erros cometidos nas questões respondidas.',
            'Ciclo de revisão espaçada a cada 7 e 21 dias dos assuntos prioritários.'
        ],
        justificativa_prioridades: `O plano prioriza as disciplinas de menor rendimento inicial (${ordenadasPorNecessidade.slice(0, 2).map(d => d.nome).join(' e ')}), alocando mais horas para acelerar o aprendizado, enquanto mantém contato regular com as demais disciplinas para sustentação.`
    };
}

// ============================================================
// 9. FORMATAÇÃO E SANITIZAÇÃO DE DADOS PARA O FRONTEND
// ============================================================

async function formatarTentativaParaFrontend(diag, revelarGabarito = false) {
    const todasQuestoes = await db.getTable('questoes');
    const todosAssuntos = await db.getTable('assuntos');
    const todasDisciplinas = await db.getTable('disciplinas');

    const mapQuestoes = new Map();
    todasQuestoes.forEach(q => mapQuestoes.set(Number(q.id), q));

    const mapAssuntos = new Map();
    todosAssuntos.forEach(a => mapAssuntos.set(Number(a.id), a));

    const mapDisciplinas = new Map();
    todasDisciplinas.forEach(d => mapDisciplinas.set(Number(d.id), d));

    const questoesIds = diag.questoes_ids || [];
    const respostasMap = diag.respostas || {};

    const questoesFormatadas = questoesIds.map((qId, index) => {
        const q = mapQuestoes.get(Number(qId));
        if (!q) return null;

        const ass = mapAssuntos.get(Number(q.assunto_id));
        const disc = ass ? mapDisciplinas.get(Number(ass.disciplina_id)) : null;

        const resp = respostasMap[String(qId)] || null;
        const altSelecionada = resp?.alternativa_selecionada || null;

        const base = {
            indice: index + 1,
            id: q.id,
            enunciado: q.enunciado,
            alternativa_a: q.alternativa_a,
            alternativa_b: q.alternativa_b,
            alternativa_c: q.alternativa_c,
            alternativa_d: q.alternativa_d,
            alternativa_e: q.alternativa_e,
            dificuldade: q.dificuldade || 'medio',
            vestibular: q.vestibular || 'ENEM',
            ano: q.ano || 2024,
            assunto_id: q.assunto_id,
            assunto_nome: ass?.nome || 'Geral',
            disciplina_id: disc?.id || 1,
            disciplina_nome: disc?.nome || 'Geral',
            alternativa_selecionada: altSelecionada,
            respondida: !!altSelecionada
        };

        // GABARITO E EXPLICAÇÃO SÓ SÃO REVELADOS QUANDO AVALIAÇÃO CONCLUÍDA!
        if (revelarGabarito && diag.status === 'concluido') {
            base.resposta_correta = q.resposta_correta;
            base.explicacao = q.explicacao || '';
            base.acertou = altSelecionada && String(altSelecionada).toUpperCase().trim() === String(q.resposta_correta).toUpperCase().trim();
        }

        return base;
    }).filter(Boolean);

    return {
        id: diag.id,
        usuario_id: diag.usuario_id,
        numero_tentativa: diag.numero_tentativa,
        status: diag.status,
        data_inicio: diag.data_inicio,
        data_fim: diag.data_fim,
        horas_semana: diag.horas_semana,
        objetivo_estudante: diag.objetivo_estudante,
        total_questoes: questoesFormatadas.length,
        total_respondidas: Object.keys(respostasMap).length,
        questoes: questoesFormatadas,
        resultado: diag.resultado || null,
        plano: diag.plano || null
    };
}

module.exports = {
    selecionar25QuestoesValidas,
    verificarStatus,
    iniciarOuRetomar,
    obterDiagnostico,
    registrarResposta,
    concluirDiagnostico,
    buscarHistorico,
    calcularComparacaoTentativas,
    gerarPlanoDiagnosticoComFallback
};
