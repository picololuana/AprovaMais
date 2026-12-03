// ============================================================
// evolucaoIntegrada.js — Serviço de Evolução Integrada do Estudante
// Conecta Redações (IA Gemini), Desempenho em Questões e Plano Adaptativo
// Aprova+
// ============================================================

'use strict';

/**
 * Trata e normaliza data de envio de redação de forma segura
 */
function obterTimestampValido(dataStr, fallbackId = 0) {
    if (!dataStr) return fallbackId;
    const t = new Date(dataStr).getTime();
    return isNaN(t) ? fallbackId : t;
}

/**
 * Formata data ISO para padrão brasileiro legível
 */
function formatarDataBR(isoString) {
    if (!isoString) return '--/--/----';
    const data = new Date(isoString);
    if (isNaN(data.getTime())) return '--/--/----';
    return data.toLocaleDateString('pt-BR');
}

/**
 * 1. Processa a evolução das redações corrigidas do estudante
 * Considera apenas redações com correções válidas e notas verificadas.
 * Não inventa pontos e não interpreta ausência de redação como nota zero.
 */
function processarEvolucaoRedacoes(redacoesUsuario) {
    if (!Array.isArray(redacoesUsuario) || redacoesUsuario.length === 0) {
        return {
            tem_dados: false,
            tem_dados_suficientes: false,
            total_corrigidas: 0,
            mensagem_estado: 'Você ainda não enviou nenhuma redação. Envie sua primeira redação para começar a acompanhar sua evolução.',
            media_geral: null,
            medias_competencias: null,
            ultima_redacao: null,
            penultima_redacao: null,
            comparacao: null,
            serie_temporal: []
        };
    }

    // Filtra apenas redações corrigidas com nota válida
    const corrigidasValidas = [];

    for (const r of redacoesUsuario) {
        if (!r) continue;
        const notaRaw = r.nota !== undefined && r.nota !== null ? r.nota : r.nota_total;
        if (notaRaw === null || notaRaw === undefined || notaRaw === '') {
            continue; // Ignora redações ainda não corrigidas
        }
        const notaNum = Number(notaRaw);
        if (isNaN(notaNum) || notaNum < 0 || notaNum > 1000) {
            continue;
        }

        let correcao = null;
        if (r.correcao_completa) {
            try {
                correcao = typeof r.correcao_completa === 'string'
                    ? JSON.parse(r.correcao_completa)
                    : r.correcao_completa;
            } catch (_) {
                correcao = null;
            }
        }

        const timestamp = obterTimestampValido(r.data_envio, Number(r.id) || 0);

        // Extrai notas das competências C1..C5 se disponíveis
        const c1 = correcao?.nota_c1 ?? (r.nota_c1 !== undefined ? Number(r.nota_c1) : null);
        const c2 = correcao?.nota_c2 ?? (r.nota_c2 !== undefined ? Number(r.nota_c2) : null);
        const c3 = correcao?.nota_c3 ?? (r.nota_c3 !== undefined ? Number(r.nota_c3) : null);
        const c4 = correcao?.nota_c4 ?? (r.nota_c4 !== undefined ? Number(r.nota_c4) : null);
        const c5 = correcao?.nota_c5 ?? (r.nota_c5 !== undefined ? Number(r.nota_c5) : null);

        const temCompetencias = [c1, c2, c3, c4, c5].every(n => n !== null && !isNaN(n));

        corrigidasValidas.push({
            id: Number(r.id),
            usuario_id: Number(r.usuario_id),
            tema: r.tema || 'Tema não informado',
            nota_total: notaNum,
            nivel: correcao?.nivel || (notaNum >= 900 ? 'Excelente' : notaNum >= 700 ? 'Bom' : notaNum >= 500 ? 'Regular' : 'Insuficiente'),
            data_envio: r.data_envio,
            data_formatada: formatarDataBR(r.data_envio),
            timestamp,
            tem_competencias: temCompetencias,
            competencias: {
                c1: temCompetencias ? Number(c1) : null,
                c2: temCompetencias ? Number(c2) : null,
                c3: temCompetencias ? Number(c3) : null,
                c4: temCompetencias ? Number(c4) : null,
                c5: temCompetencias ? Number(c5) : null
            },
            erros_gramaticais: Array.isArray(correcao?.erros_gramaticais) ? correcao.erros_gramaticais : [],
            analise_competencias: correcao?.analise_competencias || null,
            perfil_escrita: correcao?.perfil_escrita || null,
            estatisticas_textuais: correcao?.estatisticas_textuais || null
        });
    }

    if (corrigidasValidas.length === 0) {
        return {
            tem_dados: false,
            tem_dados_suficientes: false,
            total_corrigidas: 0,
            mensagem_estado: 'Você possui redações cadastradas, mas nenhuma foi corrigida ainda. Corrija suas redações para visualizar a evolução.',
            media_geral: null,
            medias_competencias: null,
            ultima_redacao: null,
            penultima_redacao: null,
            comparacao: null,
            serie_temporal: []
        };
    }

    // Ordenação estritamente cronológica crescente (da mais antiga para a mais recente)
    corrigidasValidas.sort((a, b) => a.timestamp - b.timestamp);

    const totalCorrigidas = corrigidasValidas.length;
    const somaNotas = corrigidasValidas.reduce((acc, r) => acc + r.nota_total, 0);
    const mediaGeral = Math.round(somaNotas / totalCorrigidas);

    // Cálculo das médias de competências (apenas redações com competências discriminadas)
    const comComp = corrigidasValidas.filter(r => r.tem_competencias);
    let mediasCompetencias = null;

    if (comComp.length > 0) {
        mediasCompetencias = {
            c1: Math.round(comComp.reduce((acc, r) => acc + r.competencias.c1, 0) / comComp.length),
            c2: Math.round(comComp.reduce((acc, r) => acc + r.competencias.c2, 0) / comComp.length),
            c3: Math.round(comComp.reduce((acc, r) => acc + r.competencias.c3, 0) / comComp.length),
            c4: Math.round(comComp.reduce((acc, r) => acc + r.competencias.c4, 0) / comComp.length),
            c5: Math.round(comComp.reduce((acc, r) => acc + r.competencias.c5, 0) / comComp.length)
        };
    }

    const ultima = corrigidasValidas[totalCorrigidas - 1];
    const penultima = totalCorrigidas >= 2 ? corrigidasValidas[totalCorrigidas - 2] : null;

    // Comparação entre última e penúltima redação
    let comparacao = null;
    if (penultima) {
        const deltaTotal = ultima.nota_total - penultima.nota_total;
        const compDeltas = {};
        const melhoraram = [];
        const diminuiram = [];
        const estaveis = [];

        const nomesComp = {
            c1: 'C1 — Norma Culta',
            c2: 'C2 — Tema & Repertório',
            c3: 'C3 — Argumentação & Tese',
            c4: 'C4 — Coesão Textual',
            c5: 'C5 — Proposta de Intervenção'
        };

        if (ultima.tem_competencias && penultima.tem_competencias) {
            ['c1', 'c2', 'c3', 'c4', 'c5'].forEach(cId => {
                const notaAnt = penultima.competencias[cId];
                const notaRec = ultima.competencias[cId];
                const deltaC = notaRec - notaAnt;
                const status = deltaC > 0 ? 'melhorou' : deltaC < 0 ? 'diminuiu' : 'manteve';

                compDeltas[cId] = {
                    nome: nomesComp[cId],
                    nota_anterior: notaAnt,
                    nota_recente: notaRec,
                    delta: deltaC,
                    status
                };

                if (deltaC > 0) {
                    melhoraram.push({ id: cId, nome: nomesComp[cId], delta: deltaC, nota_recente: notaRec });
                } else if (deltaC < 0) {
                    diminuiram.push({ id: cId, nome: nomesComp[cId], delta: deltaC, nota_recente: notaRec });
                } else {
                    estaveis.push({ id: cId, nome: nomesComp[cId], delta: 0, nota_recente: notaRec });
                }
            });
        }

        comparacao = {
            tem_comparacao: true,
            delta_total: deltaTotal,
            status_total: deltaTotal > 0 ? 'melhorou' : deltaTotal < 0 ? 'diminuiu' : 'manteve',
            tendencia_total: deltaTotal > 0 ? 'melhoria' : deltaTotal < 0 ? 'queda' : 'estavel',
            rotulo_variacao: deltaTotal > 0 ? `+${deltaTotal} pontos` : deltaTotal < 0 ? `${deltaTotal} pontos` : 'Estável',
            redacao_anterior: {
                id: penultima.id,
                tema: penultima.tema,
                data: penultima.data_formatada,
                nota_total: penultima.nota_total
            },
            redacao_recente: {
                id: ultima.id,
                tema: ultima.tema,
                data: ultima.data_formatada,
                nota_total: ultima.nota_total
            },
            detalhe_competencias: compDeltas,
            competencias_melhoraram: melhoraram,
            competencias_diminuiram: diminuiram,
            competencias_estaveis: estaveis
        };
    }

    const serieTemporal = corrigidasValidas.map((r, idx) => ({
        indice: idx + 1,
        id: r.id,
        tema: r.tema,
        data_envio: r.data_envio,
        data_formatada: r.data_formatada,
        nota_total: r.nota_total,
        nivel: r.nivel,
        competencias: r.competencias,
        total_desvios_gramaticais: r.erros_gramaticais.filter(e => e.tipo_gravidade !== 'sugestao_estilo').length
    }));

    return {
        tem_dados: true,
        tem_dados_suficientes: totalCorrigidas >= 2,
        total_corrigidas: totalCorrigidas,
        media_geral: mediaGeral,
        medias_competencias: mediasCompetencias,
        ultima_redacao: {
            id: ultima.id,
            tema: ultima.tema,
            data_envio: ultima.data_envio,
            data_formatada: ultima.data_formatada,
            nota_total: ultima.nota_total,
            nivel: ultima.nivel,
            competencias: ultima.competencias
        },
        penultima_redacao: penultima ? {
            id: penultima.id,
            tema: penultima.tema,
            data_envio: penultima.data_envio,
            data_formatada: penultima.data_formatada,
            nota_total: penultima.nota_total,
            nivel: penultima.nivel,
            competencias: penultima.competencias
        } : null,
        comparacao,
        serie_temporal: serieTemporal,
        mensagem_estado: totalCorrigidas === 1
            ? 'Você possui 1 redação corrigida. Envie sua próxima redação para acompanhar o comparativo de evolução entre textos.'
            : null
    };
}

/**
 * 2. Identifica dificuldades recorrentes nas redações do estudante
 * REGRA ESTRITA: Não conclui dificuldade recorrente com base em uma única ocorrência.
 * Requer ao menos 2 ocorrências ou 2 redações diferentes.
 * Não conta sugestões de estilo como erros gramaticais objetivos.
 */
function identificarDificuldadesRecorrentesRedacao(redacoesCorrigidas) {
    if (!Array.isArray(redacoesCorrigidas) || redacoesCorrigidas.length === 0) {
        return {
            tem_dados: false,
            tem_dados_suficientes: false,
            total_redacoes_analisadas: 0,
            mensagem: 'Nenhuma redação corrigida para mapear dificuldades recorrentes.',
            dificuldades_recorrentes: [],
            competencias_criticas: []
        };
    }

    const totalRedacoes = redacoesCorrigidas.length;

    // Se houver apenas 1 redação, os dados são insuficientes para declarar RECORRÊNCIA
    if (totalRedacoes < 2) {
        return {
            tem_dados: true,
            tem_dados_suficientes: false,
            total_redacoes_analisadas: 1,
            mensagem: 'Amostra inicial (apenas 1 redação corrigida). O Aprova+ exige pelo menos 2 redações para confirmar dificuldades recorrentes com rigor pedagógico.',
            dificuldades_recorrentes: [],
            competencias_criticas: []
        };
    }

    const dificuldadesRecorrentes = [];
    const mapaErrosPorCategoria = new Map();

    // 1. Mapeamento de desvios objetivos de Norma Culta (C1)
    redacoesCorrigidas.forEach(redacao => {
        const erros = Array.isArray(redacao.erros_gramaticais) ? redacao.erros_gramaticais : [];
        erros.forEach(e => {
            // Ignora explicitamente sugestões de estilo
            if (e.tipo_gravidade === 'sugestao_estilo') {
                return;
            }

            const cat = e.categoria || 'Norma Culta';
            if (!mapaErrosPorCategoria.has(cat)) {
                mapaErrosPorCategoria.set(cat, {
                    categoria: cat,
                    total_ocorrencias: 0,
                    redacoes_ids: new Set(),
                    exemplos: []
                });
            }

            const registro = mapaErrosPorCategoria.get(cat);
            registro.total_ocorrencias++;
            registro.redacoes_ids.add(redacao.id);
            if (registro.exemplos.length < 2 && e.trecho_original) {
                registro.exemplos.push({
                    trecho: e.trecho_original,
                    termo: e.termo_destaque || '',
                    sugestao: e.sugestao || ''
                });
            }
        });
    });

    // Filtra apenas categorias com recorrência comprovada (presente em 2+ redações OU >= 3 ocorrências em 2+ redações analisadas)
    for (const [cat, dados] of mapaErrosPorCategoria.entries()) {
        const qtdRedacoes = dados.redacoes_ids.size;
        if (qtdRedacoes >= 2 || (dados.total_ocorrencias >= 3 && totalRedacoes >= 2)) {
            dificuldadesRecorrentes.push({
                tipo: 'norma_culta',
                eixo: 'Competência 1 (Norma Culta)',
                competencia_id: 'c1',
                categoria: cat,
                titulo: `Desvios recorrentes de ${cat}`,
                total_ocorrencias: dados.total_ocorrencias,
                redacoes_afetadas: qtdRedacoes,
                total_redacoes_analisadas: totalRedacoes,
                evidencia: `Identificadas ${dados.total_ocorrencias} ocorrências de ${cat} distribuídas em ${qtdRedacoes} de ${totalRedacoes} redações corrigidas.`,
                exemplos: dados.exemplos,
                por_que_importa: 'Desvios gramaticais recorrentes penalizam diretamente a nota da Competência 1 na grade oficial do ENEM (que tolera apenas falhas pontuais e isoladas para notas acima de 160).',
                atividade_pratica: `Praticar exercícios focados em ${cat.toLowerCase()} e revisar os trechos assinalados antes de enviar o próximo texto.`,
                tempo_estimado_minutos: 30,
                link_acao: 'redacao.html'
            });
        }
    }

    // 2. Mapeamento de fragilidades em C2, C3, C4 e C5
    const contagemBaixaNotaComp = {
        c2: { nome: 'Competência 2 (Tema & Repertório)', count: 0, temas: [], motivo: 'nota <= 120 pontos' },
        c3: { nome: 'Competência 3 (Argumentação & Tese)', count: 0, temas: [], motivo: 'nota <= 120 pontos' },
        c4: { nome: 'Competência 4 (Coesão Textual)', count: 0, temas: [], motivo: 'nota <= 120 pontos' },
        c5: { nome: 'Competência 5 (Proposta de Intervenção)', count: 0, temas: [], motivo: 'nota <= 120 pontos' }
    };

    let detalhamentoAusenteCount = 0;
    let agenteAusenteCount = 0;

    redacoesCorrigidas.forEach(r => {
        if (!r.tem_competencias) return;

        ['c2', 'c3', 'c4', 'c5'].forEach(cId => {
            const notaC = r.competencias[cId];
            if (notaC !== null && notaC <= 120) {
                contagemBaixaNotaComp[cId].count++;
                if (contagemBaixaNotaComp[cId].temas.length < 2) {
                    contagemBaixaNotaComp[cId].temas.push(r.tema);
                }
            }
        });

        // Verifica elementos estruturais de C5
        const el = r.analise_competencias?.c5?.elementos;
        if (el) {
            if (el.detalhamento && el.detalhamento.presente === false) {
                detalhamentoAusenteCount++;
            }
            if (el.agente && el.agente.presente === false) {
                agenteAusenteCount++;
            }
        }
    });

    // C2 recorrente
    if (contagemBaixaNotaComp.c2.count >= 2) {
        dificuldadesRecorrentes.push({
            tipo: 'competencia',
            eixo: 'Competência 2 (Tema & Repertório)',
            competencia_id: 'c2',
            titulo: 'Repertório sociocultural ou desenvolvimento temático limitado',
            total_ocorrencias: contagemBaixaNotaComp.c2.count,
            redacoes_afetadas: contagemBaixaNotaComp.c2.count,
            total_redacoes_analisadas: totalRedacoes,
            evidencia: `Nota de Competência 2 permaneceu em 120 pontos ou menos em ${contagemBaixaNotaComp.c2.count} de ${totalRedacoes} redações avaliadas.`,
            exemplos: contagemBaixaNotaComp.c2.temas.map(t => ({ trecho: `Redação sobre: "${t}"`, termo: '', sugestao: 'Inserir dados estatísticos, alusões históricas ou conceitos filosóficos legitimados e produtivos' })),
            por_que_importa: 'No ENEM, o repertório legitimado, pertinente e produtivo é indispensável para ultrapassar os 120 pontos na Competência 2.',
            atividade_pratica: 'Construir um fichamento temático com 3 repertórios coringas (filosofia, legislação e dados de órgãos públicos) aplicáveis a temas sociais.',
            tempo_estimado_minutos: 45,
            link_acao: 'redacao.html'
        });
    }

    // C3 recorrente
    if (contagemBaixaNotaComp.c3.count >= 2) {
        dificuldadesRecorrentes.push({
            tipo: 'competencia',
            eixo: 'Competência 3 (Argumentação & Projeto de Texto)',
            competencia_id: 'c3',
            titulo: 'Argumentação pouco desenvolvida ou tese frágil',
            total_ocorrencias: contagemBaixaNotaComp.c3.count,
            redacoes_afetadas: contagemBaixaNotaComp.c3.count,
            total_redacoes_analisadas: totalRedacoes,
            evidencia: `Avaliação em C3 ficou abaixo do nível satisfatório (<= 120 pontos) em ${contagemBaixaNotaComp.c3.count} redações.`,
            exemplos: contagemBaixaNotaComp.c3.temas.map(t => ({ trecho: `Tema: "${t}"`, termo: '', sugestao: 'Estruturar relações de causa e consequência para fundamentar os argumentos' })),
            por_que_importa: 'Argumentos apenas expositivos ou superficiais limitam a nota a 120 pontos; a banca exige projeto de texto estratégico com posicionamento crítico claro.',
            atividade_pratica: 'Escrever dois parágrafos argumentativos focando na cadeia lógica: Tópico Frasal -> Causa -> Consequência -> Fechamento crítico.',
            tempo_estimado_minutos: 40,
            link_acao: 'redacao.html'
        });
    }

    // C4 recorrente
    if (contagemBaixaNotaComp.c4.count >= 2) {
        dificuldadesRecorrentes.push({
            tipo: 'competencia',
            eixo: 'Competência 4 (Coesão Textual)',
            competencia_id: 'c4',
            titulo: 'Repertório coesivo insuficiente ou repetições de conectivos',
            total_ocorrencias: contagemBaixaNotaComp.c4.count,
            redacoes_afetadas: contagemBaixaNotaComp.c4.count,
            total_redacoes_analisadas: totalRedacoes,
            evidencia: `Aproveitamento na Competência 4 apresentou fragilidades em ${contagemBaixaNotaComp.c4.count} redações avaliadas.`,
            exemplos: contagemBaixaNotaComp.c4.temas.map(t => ({ trecho: `Redação: "${t}"`, termo: '', sugestao: 'Variar operadores argumentativos inter e intraparágrafos' })),
            por_que_importa: 'A Competência 4 exige a presença de conectivos interparágrafos em pelo menos dois momentos e variedade dentro dos períodos para notas de 160 a 200.',
            atividade_pratica: 'Treinar conectivos interparágrafos variados como "Nessa perspectiva,", "Ademais,", "Em contrapartida," e "Por conseguinte,".',
            tempo_estimado_minutos: 30,
            link_acao: 'redacao.html'
        });
    }

    // C5 recorrente
    if (contagemBaixaNotaComp.c5.count >= 2 || detalhamentoAusenteCount >= 2) {
        const motivoEsp = detalhamentoAusenteCount >= 2
            ? `Detalhamento da proposta não foi identificado em ${detalhamentoAusenteCount} redações.`
            : `Pontuação na Competência 5 permaneceu em 120 pontos ou menos em ${contagemBaixaNotaComp.c5.count} redações.`;

        dificuldadesRecorrentes.push({
            tipo: 'competencia',
            eixo: 'Competência 5 (Proposta de Intervenção)',
            competencia_id: 'c5',
            titulo: 'Proposta de intervenção incompleta ou sem detalhamento',
            total_ocorrencias: Math.max(contagemBaixaNotaComp.c5.count, detalhamentoAusenteCount),
            redacoes_afetadas: Math.max(contagemBaixaNotaComp.c5.count, detalhamentoAusenteCount),
            total_redacoes_analisadas: totalRedacoes,
            evidencia: motivoEsp,
            exemplos: [{ trecho: 'Proposta de Intervenção', termo: 'Detalhamento', sugestao: 'Acrescentar explicação explicativa com travessões ou vírgulas (ex.: ", com o objetivo de... mediante ..., como...")' }],
            por_que_importa: 'Cada um dos 5 elementos (Agente, Ação, Meio/Modo, Finalidade e Detalhamento) vale exatamente 40 pontos na grade do ENEM.',
            atividade_pratica: 'Elaborar uma proposta de intervenção completa utilizando o checklist dos 5 elementos obrigatórios do Aprova+.',
            tempo_estimado_minutos: 35,
            link_acao: 'redacao.html'
        });
    }

    return {
        tem_dados: true,
        tem_dados_suficientes: true,
        total_redacoes_analisadas: totalRedacoes,
        mensagem: dificuldadesRecorrentes.length === 0
            ? 'Nenhum padrão de dificuldade recorrente foi identificado nas suas redações. Excelente domínio técnico!'
            : null,
        dificuldades_recorrentes: dificuldadesRecorrentes
    };
}

/**
 * 3. Gera Recomendações Integradas combinando Questões, Redações e Plano
 * Distribui o tempo dentro das horas semanais declaradas pelo aluno.
 */
function gerarRecomendacoesIntegradas(desempenhoQuestoes, evolucaoRedacoes, planoAtivo = null) {
    const recomendacoes = [];
    let idRec = 1;

    // Horas semanais disponíveis no plano (se não houver plano, usa padrão pedagógico de 8h/semana)
    const horasSemanaisPlano = planoAtivo && Number(planoAtivo.horas_semana) > 0
        ? Number(planoAtivo.horas_semana)
        : 8;

    // A. Recomendações originadas das Dificuldades Recorrentes em Redações
    const difRedacoes = evolucaoRedacoes?.dificuldades_recorrentes || [];
    difRedacoes.forEach(dr => {
        recomendacoes.push({
            id: idRec++,
            origem: 'redacao',
            tipo_categoria: dr.tipo === 'norma_culta' ? 'Língua Portuguesa / Redação' : 'Produção Textual ENEM',
            titulo: dr.titulo,
            o_que_melhorar: `Corrigir e aprimorar ${(dr.eixo || dr.titulo || 'este aspecto').toLowerCase()}.`,
            dados_reais_suporte: dr.evidencia || dr.dados_reais_suporte || 'Identificado no histórico de redações',
            por_que_importa: dr.por_que_importa,
            atividade_pratica: dr.atividade_pratica,
            tempo_estimado_minutos: dr.tempo_estimado_minutos || 35,
            prioridade: 'Alta',
            badge_classe: 'badge-tipo-atencao',
            icone: dr.tipo === 'norma_culta' ? 'fa-spell-check' : 'fa-pen-nib',
            link_acao: dr.link_acao || 'redacao.html',
            rotulo_acao: 'Praticar na Redação'
        });
    });

    // B. Recomendações originadas dos Pontos Críticos em Questões
    const pontosAtencaoQuestoes = desempenhoQuestoes?.pontos_atencao || [];
    pontosAtencaoQuestoes.slice(0, 3).forEach(pa => {
        const ehCritico = pa.percentual < 40;
        const tempoMin = ehCritico ? 45 : 30;

        recomendacoes.push({
            id: idRec++,
            origem: 'questoes',
            tipo_categoria: pa.disciplina_nome || 'Disciplina',
            titulo: `Reforço em ${pa.nome}`,
            o_que_melhorar: `Revisar os conceitos teóricos fundamentais e praticar exercícios de ${pa.nome}.`,
            dados_reais_suporte: `Aproveitamento de ${pa.percentual}% (${pa.acertos} acerto(s) e ${pa.erros} erro(s) em ${pa.total} questões respondidas).`,
            por_que_importa: ehCritico
                ? `Rendimento abaixo de 40% em assunto com relevância no ENEM; erros recorrentes indicam lacuna conceitual que impacta a nota TRI.`
                : `Aproveitamento de ${pa.percentual}% demanda consolidação prática para evitar perda de questões de nível médio na prova.`,
            atividade_pratica: `Resolver uma sessão adaptativa de 5 a 10 questões de ${pa.nome} focando na análise dos comentários de erro.`,
            tempo_estimado_minutos: tempoMin,
            prioridade: ehCritico ? 'Alta' : 'Média',
            badge_classe: ehCritico ? 'badge-tipo-atencao' : 'badge-tipo-reforco',
            icone: 'fa-bullseye',
            link_acao: `estudar.html?assunto=${pa.id}&disciplina=${pa.disciplina_id}&adaptativo=true`,
            rotulo_acao: 'Praticar Questões'
        });
    });

    // C. Verificação de Sinergia Integrada (ex: Dificuldade em Gramática na redação E em Linguagens nas questões)
    const temDifNormaCulta = difRedacoes.some(d => d.tipo === 'norma_culta');
    const temDifLinguagens = pontosAtencaoQuestoes.some(p => (p.disciplina_nome || '').toLowerCase().includes('linguag') || (p.disciplina_nome || '').toLowerCase().includes('portug'));

    if (temDifNormaCulta && temDifLinguagens) {
        // Encontra o item de norma culta para detalhar
        const difNC = difRedacoes.find(d => d.tipo === 'norma_culta');
        recomendacoes.unshift({
            id: idRec++,
            origem: 'integrada',
            tipo_categoria: 'Sinergia Linguagens & Redação',
            titulo: 'Alinhamento Integrado: Gramática Aplicada e Norma Culta',
            o_que_melhorar: 'Integrar o estudo teórico de sintaxe das questões com a aplicação prática na escrita da redação.',
            dados_reais_suporte: `Identificada dupla evidência: desvios recorrentes de ${difNC.categoria} em redações e rendimento abaixo da média em questões de Língua Portuguesa.`,
            por_que_importa: 'A convergência entre a teoria gramatical e a competência de escrita é o caminho mais rápido para consolidar a nota 160+ na Competência 1 e elevar o acerto em Linguagens no ENEM.',
            atividade_pratica: 'Resolver 5 questões de sintaxe/pontuação e, logo em seguida, reescrever os trechos assinalados da sua última redação.',
            tempo_estimado_minutos: 45,
            prioridade: 'Alta',
            badge_classe: 'badge-tipo-atencao',
            icone: 'fa-wand-magic-sparkles',
            link_acao: 'estudar.html?disciplina=1&adaptativo=true',
            rotulo_acao: 'Estudo Integrado'
        });
    }

    // D. Ajusta os tempos para respeitar rigorosamente as horas semanais disponíveis no plano
    const tempoTotalMinutosDisponiveis = horasSemanaisPlano * 60;
    const somaMinutos = recomendacoes.reduce((acc, r) => acc + r.tempo_estimado_minutos, 0);

    if (somaMinutos > tempoTotalMinutosDisponiveis && recomendacoes.length > 0) {
        const fator = tempoTotalMinutosDisponiveis / somaMinutos;
        recomendacoes.forEach(r => {
            r.tempo_estimado_minutos = Math.max(15, Math.round((r.tempo_estimado_minutos * fator) / 5) * 5);
        });
    }

    return {
        horas_semanais_base: horasSemanaisPlano,
        total_recomendacoes: recomendacoes.length,
        tem_dados_suficientes: (desempenhoQuestoes?.total_questoes >= 3) || (evolucaoRedacoes?.total_corrigidas >= 2),
        recomendacoes: recomendacoes.slice(0, 6)
    };
}

module.exports = {
    obterTimestampValido,
    formatarDataBR,
    processarEvolucaoRedacoes,
    identificarDificuldadesRecorrentesRedacao,
    gerarRecomendacoesIntegradas
};
