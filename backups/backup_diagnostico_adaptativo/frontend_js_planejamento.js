// ==========================================
// VERIFICAR USUÁRIO
// ==========================================

const usuarioSalvo = localStorage.getItem('usuario');

if (!usuarioSalvo) {
    window.location.href = 'login.html';
}

const usuario = JSON.parse(usuarioSalvo);


// ==========================================
// CARREGAR PLANOS
// ==========================================

async function carregarPlanos() {

    try {

        const resposta = await fetch(
            `http://localhost:3000/api/usuarios/planos/${usuario.id}`
        );

        const dados = await resposta.json();

        if (!dados.sucesso) {
            throw new Error(
                dados.mensagem || 'Não foi possível carregar os planos.'
            );
        }

        mostrarPlanos(dados.planos);

    } catch (erro) {

        console.error('Erro ao carregar planos:', erro);

        document.getElementById('listaPlanos').innerHTML = `
            <div class="mensagem-desempenho">
                <i class="fa-solid fa-circle-exclamation"></i>

                <div>
                    <h2>Não foi possível carregar seus planos.</h2>

                    <p>
                        Verifique se o servidor está funcionando.
                    </p>
                </div>
            </div>
        `;
    }
}


// ==========================================
// MOSTRAR PLANOS
// ==========================================

function mostrarPlanos(planos) {

    const listaPlanos = document.getElementById('listaPlanos');

    if (planos.length === 0) {

        listaPlanos.innerHTML = `
            <div class="mensagem-desempenho">

                <i class="fa-solid fa-lightbulb"></i>

                <div>
                    <h2>Nenhum plano criado ainda</h2>

                    <p>
                        Crie seu primeiro plano de estudos para
                        começar a organizar sua rotina.
                    </p>
                </div>

            </div>
        `;

        return;
    }


    // ==========================================
    // AGRUPAR DISCIPLINAS DO MESMO PLANO
    // ==========================================

    const planosAgrupados = {};

    planos.forEach(plano => {

        if (!planosAgrupados[plano.nome_plano]) {

            planosAgrupados[plano.nome_plano] = {
                nome: plano.nome_plano,
                horas: plano.horas_semana,
                inicio: plano.data_inicio,
                fim: plano.data_fim,
                status: plano.status,
                disciplinas: []
            };
        }

        planosAgrupados[plano.nome_plano]
            .disciplinas
            .push(plano.disciplina);

    });


    listaPlanos.innerHTML = '';

    // Atualizar indicadores
    atualizarIndicadores(planosAgrupados);


    // ==========================================
    // CRIAR CARDS
    // ==========================================

    Object.values(planosAgrupados).forEach(plano => {

        const card = document.createElement('div');

        card.className = 'card-plano';


        const dataInicio = formatarData(plano.inicio);
        const dataFim = formatarData(plano.fim);


        card.innerHTML = `

            <div class="cabecalho-card-plano">

                <div class="icone-plano">
                    <i class="fa-solid fa-bullseye"></i>
                </div>

                <div>

                    <h2>${plano.nome}</h2>

                    <span class="status-plano">
                        ${plano.status}
                    </span>

                </div>

            </div>


            <div class="informacoes-plano">

                <div>
                    <i class="fa-solid fa-clock"></i>

                    <span>
                        ${plano.horas} horas por semana
                    </span>
                </div>


                <div>
                    <i class="fa-solid fa-calendar"></i>

                    <span>
                        ${dataInicio} até ${dataFim}
                    </span>
                </div>


                <div>
                    <i class="fa-solid fa-book"></i>

                    <span>
                        ${plano.disciplinas.join(' • ')}
                    </span>
                </div>

            </div>


            <div class="acoes-plano">

                <button
                    type="button"
                    class="btn-acessar-plano">

                    <i class="fa-solid fa-eye"></i>
                    Acessar

                </button>


                <button
                    type="button"
                    class="btn-editar-plano">

                    <i class="fa-solid fa-pen"></i>
                    Editar

                </button>


                <button
                    type="button"
                    class="btn-excluir-plano">

                    <i class="fa-solid fa-trash"></i>
                    Excluir

                </button>

            </div>

        `;


        // ==========================================
        // BOTÃO ACESSAR
        // ==========================================

        const btnAcessar =
            card.querySelector('.btn-acessar-plano');

        btnAcessar.addEventListener('click', () => {

            alert(
                `Plano: ${plano.nome}\n\n` +
                `Horas por semana: ${plano.horas}\n` +
                `Período: ${dataInicio} até ${dataFim}\n\n` +
                `Disciplinas:\n${plano.disciplinas.join(', ')}`
            );

        });


        // ==========================================
        // BOTÃO EDITAR
        // ==========================================

        const btnEditar =
            card.querySelector('.btn-editar-plano');

        btnEditar.addEventListener('click', () => {

            window.location.href =
                `criar-plano.html?editar=${encodeURIComponent(plano.nome)}`;

        });


        // ==========================================
        // BOTÃO EXCLUIR
        // ==========================================

        const btnExcluir =
            card.querySelector('.btn-excluir-plano');

        btnExcluir.addEventListener('click', async () => {

            const confirmar = confirm(
                `Deseja realmente excluir o plano "${plano.nome}"?`
            );

            if (!confirmar) {
                return;
            }


            try {

                const resposta = await fetch(
                    `http://localhost:3000/api/usuarios/planos/${encodeURIComponent(plano.nome)}`,
                    {
                        method: 'DELETE',

                        headers: {
                            'Content-Type': 'application/json'
                        },

                        body: JSON.stringify({
                            usuario_id: usuario.id
                        })
                    }
                );


                const dados = await resposta.json();


                if (!dados.sucesso) {
                    throw new Error(
                        dados.mensagem ||
                        'Não foi possível excluir o plano.'
                    );
                }


                alert('Plano excluído com sucesso!');

                carregarPlanos();
                carregarPlanejamentoAdaptativo();


            } catch (erro) {

                console.error(
                    'Erro ao excluir plano:',
                    erro
                );

                alert(
                    'Não foi possível excluir o plano.'
                );

            }

        });


        listaPlanos.appendChild(card);

    });

}


// ==========================================
// ATUALIZAR INDICADORES DO TOPO
// ==========================================

function atualizarIndicadores(planosAgrupados) {
    const cards = document.querySelectorAll('.cards-indicadores .card-desempenho strong');
    if (cards.length < 3) return;

    const listPlanos = Object.values(planosAgrupados);
    const totalHoras = listPlanos.reduce((sum, p) => sum + Number(p.horas || 0), 0);
    const todasDisciplinas = new Set();
    listPlanos.forEach(p => p.disciplinas.forEach(d => todasDisciplinas.add(d)));

    cards[0].textContent = `${totalHoras}h`;
    cards[1].textContent = todasDisciplinas.size;
    cards[2].textContent = listPlanos.length;
}


// ==========================================
// FORMATAR DATA
// ==========================================

function formatarData(data) {

    const dataObj = new Date(data);

    return dataObj.toLocaleDateString('pt-BR');

}


// ==========================================
// PLANEJAMENTO ADAPTATIVO
// ==========================================

let planoSelecionadoAdaptativo = null;

async function carregarPlanejamentoAdaptativo(nomePlano = null) {

    const secao = document.getElementById('secaoAdaptativo');
    if (!secao) return;

    const listaP = document.getElementById('listaPrioridades');
    if (listaP && (!listaP.children || listaP.children.length === 0)) {
        secao.style.display = 'block';
        listaP.innerHTML = `
            <div class="vazio-adaptativo" style="padding: 1.5rem; text-align: center; color: var(--cinza);">
                <i class="fa-solid fa-spinner fa-spin" style="font-size: 24px; color: var(--azul); margin-bottom: 8px;"></i>
                <p style="margin: 0; font-size: 14px;">Calculando prioridades personalizadas...</p>
            </div>
        `;
    }

    try {

        let url = `http://localhost:3000/api/usuarios/planejamento-adaptativo/${usuario.id}`;
        if (nomePlano) {
            url += `?plano=${encodeURIComponent(nomePlano)}`;
        }

        const resposta = await fetch(url);
        const dados = await resposta.json();

        if (!dados.sucesso || !dados.planejamento) {
            throw new Error(dados.mensagem || 'Erro ao buscar planejamento.');
        }

        renderizarAdaptativo(dados.planejamento);

    } catch (erro) {
        console.error('Erro ao carregar planejamento adaptativo:', erro);

        secao.style.display = 'block';
        secao.innerHTML = `
            <div class="mensagem-desempenho">
                <i class="fa-solid fa-circle-exclamation"></i>
                <div>
                    <h2>Não foi possível carregar as recomendações.</h2>
                    <p>Verifique a conexão com o servidor e tente novamente.</p>
                </div>
            </div>
        `;
    }
}


// ==========================================
// RENDERIZAR PLANEJAMENTO ADAPTATIVO
// ==========================================

function renderizarAdaptativo(plan) {

    const secao = document.getElementById('secaoAdaptativo');
    secao.style.display = 'block';

    // Seletor de planos se houver múltiplos
    renderizarSeletorPlanos(plan);

    // Resumo do desempenho
    renderizarResumoAdaptativo(plan);

    // Proposta de ajuste adaptativo integrado (autonomia do estudante)
    renderizarPropostaAdaptativa(plan);

    // Prioridades recomendadas
    renderizarPrioridades(plan);

    // Distribuição de tempo
    renderizarDistribuicaoTempo(plan);

    // Reforço
    renderizarBlocoReforco(plan);

    // Diagnóstico pendente
    renderizarBlocoDiagnostico(plan);
}

// ==========================================
// PROPOSTA DE AJUSTE ADAPTATIVO INTEGRADO
// ==========================================

function renderizarPropostaAdaptativa(plan) {
    const container = document.getElementById('blocoPropostaAdaptativa');
    if (!container) return;

    const proposta = plan.proposta_ajuste_adaptativo;
    if (!proposta || !proposta.tem_proposta || !proposta.distribuicao_sugerida || proposta.distribuicao_sugerida.length === 0) {
        container.style.display = 'none';
        container.innerHTML = '';
        return;
    }

    container.style.display = 'block';

    const horasSemana = proposta.horas_semana || (plan.plano_ativo ? plan.plano_ativo.horas_semana : 0);
    const justificativa = proposta.justificativa || 'Ajuste calculado para otimizar seus pontos com maior oportunidade de melhoria.';

    let cardsDistribuicaoHtml = '';
    proposta.distribuicao_sugerida.forEach(item => {
        const icone = (item.disciplina || '').toLowerCase().includes('red') ? 'fa-pen-nib' : 'fa-book';
        cardsDistribuicaoHtml += `
            <div class="card-item-proposta">
                <div class="card-item-proposta-topo">
                    <span class="card-item-proposta-nome">
                        <i class="fa-solid ${icone}"></i> ${item.disciplina}
                    </span>
                    <span class="card-item-proposta-horas">${item.horas_sugeridas}h/sem</span>
                </div>
                <div class="card-item-proposta-motivo">
                    ${item.justificativa}
                </div>
            </div>
        `;
    });

    container.innerHTML = `
        <div class="banner-ajuste-adaptativo">
            <div class="cabecalho-ajuste">
                <div>
                    <h3>
                        <i class="fa-solid fa-wand-magic-sparkles"></i>
                        Sugestão de Ajuste Adaptativo Integrado
                    </h3>
                    <p style="margin: 4px 0 0 0; font-size: 13.5px; color: #64748B;">
                        Plano: <strong>${proposta.plano_nome}</strong> (${horasSemana}h semanais declaradas)
                    </p>
                </div>
                <span class="badge-ajuste-sugerido">
                    <i class="fa-solid fa-bolt"></i> Otimização recomendada
                </span>
            </div>

            <p class="descricao-ajuste">
                ${justificativa} O Aprova+ calculou uma nova divisão das suas <strong>${horasSemana} horas semanais</strong>, priorizando áreas críticas identificadas nas questões e redações sem aumentar sua carga total de estudos.
            </p>

            <div class="grid-distribuicao-proposta">
                ${cardsDistribuicaoHtml}
            </div>

            <div class="acoes-ajuste-botoes">
                <button type="button" class="btn-aplicar-ajuste" id="btnAplicarAjusteAdaptativo">
                    <i class="fa-solid fa-check"></i>
                    Aplicar Alterações ao Plano
                </button>
                <button type="button" class="btn-manter-ajuste" id="btnManterPlanoAtual">
                    <i class="fa-solid fa-shield-halved"></i>
                    Manter Plano Atual
                </button>
                <span id="feedbackAjusteAdaptativo" class="status-feedback-ajuste" style="display:none;"></span>
            </div>
        </div>
    `;

    const btnAplicar = document.getElementById('btnAplicarAjusteAdaptativo');
    const btnManter = document.getElementById('btnManterPlanoAtual');
    const feedback = document.getElementById('feedbackAjusteAdaptativo');

    if (btnAplicar) {
        btnAplicar.addEventListener('click', async () => {
            btnAplicar.disabled = true;
            btnManter.disabled = true;
            btnAplicar.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Aplicando...';

            try {
                const resp = await fetch('http://localhost:3000/api/usuarios/planos/aplicar-adaptativo', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        usuario_id: usuario.id,
                        plano_nome: proposta.plano_nome,
                        distribuicao_sugerida: proposta.distribuicao_sugerida,
                        acao: 'aplicar'
                    })
                });

                const dados = await resp.json();
                if (dados.sucesso) {
                    feedback.style.display = 'inline-flex';
                    feedback.style.color = '#059669';
                    feedback.innerHTML = '<i class="fa-solid fa-circle-check"></i> Plano atualizado com sucesso!';
                    setTimeout(() => {
                        carregarPlanos();
                        carregarPlanejamentoAdaptativo(proposta.plano_nome);
                    }, 1200);
                } else {
                    throw new Error(dados.mensagem || 'Falha ao aplicar alterações.');
                }
            } catch (err) {
                console.error('Erro ao aplicar ajuste adaptativo:', err);
                feedback.style.display = 'inline-flex';
                feedback.style.color = '#DC2626';
                feedback.innerHTML = '<i class="fa-solid fa-circle-exclamation"></i> Erro ao atualizar plano.';
                btnAplicar.disabled = false;
                btnManter.disabled = false;
                btnAplicar.innerHTML = '<i class="fa-solid fa-check"></i> Aplicar Alterações ao Plano';
            }
        });
    }

    if (btnManter) {
        btnManter.addEventListener('click', () => {
            container.style.display = 'none';
        });
    }
}


// ==========================================
// SELETOR DE PLANOS
// ==========================================

function renderizarSeletorPlanos(plan) {
    const container = document.getElementById('seletorPlanoAdaptativo');
    const select = document.getElementById('selectPlanoAdaptativo');
    if (!container || !select) return;

    if (!plan.todos_planos || plan.todos_planos.length <= 1) {
        container.style.display = 'none';
        return;
    }

    container.style.display = 'flex';
    select.innerHTML = '';

    plan.todos_planos.forEach(p => {
        const opt = document.createElement('option');
        opt.value = p.nome;
        opt.textContent = p.nome;
        if (plan.plano_ativo && plan.plano_ativo.nome === p.nome) {
            opt.selected = true;
        }
        select.appendChild(opt);
    });

    // Remover listeners antigos clonando o select
    const newSelect = select.cloneNode(true);
    select.parentNode.replaceChild(newSelect, select);
    newSelect.id = 'selectPlanoAdaptativo';

    newSelect.addEventListener('change', () => {
        carregarPlanejamentoAdaptativo(newSelect.value);
    });
}


// ==========================================
// RESUMO DO DESEMPENHO
// ==========================================

function renderizarResumoAdaptativo(plan) {
    const container = document.getElementById('resumoAdaptativo');
    if (!container) return;

    const resumo = plan.resumo_desempenho || {};
    const planoAtivo = plan.plano_ativo;
    const temDados = plan.tem_dados_suficientes;

    let htmlCards = '';

    // Card: Questões respondidas
    htmlCards += `
        <div class="card-adaptativo">
            <div class="icone-card-adaptativo" style="background: var(--azul-claro); color: var(--azul-escuro);">
                <i class="fa-solid fa-clipboard-check"></i>
            </div>
            <div class="info-card-adaptativo">
                <span class="valor-card-adaptativo">${resumo.total_questoes || 0}</span>
                <span class="rotulo-card-adaptativo">Questões analisadas</span>
            </div>
        </div>
    `;

    // Card: Aproveitamento
    const percColor = (resumo.percentual || 0) >= 60 ? '#10B981' :
                      (resumo.percentual || 0) >= 40 ? '#F59E0B' : '#EF4444';
    htmlCards += `
        <div class="card-adaptativo">
            <div class="icone-card-adaptativo" style="background: ${percColor}15; color: ${percColor};">
                <i class="fa-solid fa-chart-pie"></i>
            </div>
            <div class="info-card-adaptativo">
                <span class="valor-card-adaptativo">${resumo.percentual != null ? resumo.percentual + '%' : '—'}</span>
                <span class="rotulo-card-adaptativo">Aproveitamento geral</span>
            </div>
        </div>
    `;

    // Card: Status dos dados
    const statusIcon = temDados ? 'fa-circle-check' : 'fa-circle-info';
    const statusColor = temDados ? '#10B981' : '#6B7280';
    const statusTexto = temDados ? 'Dados suficientes' : 'Coletando dados';
    htmlCards += `
        <div class="card-adaptativo">
            <div class="icone-card-adaptativo" style="background: ${statusColor}15; color: ${statusColor};">
                <i class="fa-solid ${statusIcon}"></i>
            </div>
            <div class="info-card-adaptativo">
                <span class="valor-card-adaptativo" style="font-size: 16px;">${statusTexto}</span>
                <span class="rotulo-card-adaptativo">${temDados ? 'Recomendações personalizadas ativas' : 'Responda mais questões para personalizar'}</span>
            </div>
        </div>
    `;

    // Card: Plano ativo
    if (planoAtivo) {
        htmlCards += `
            <div class="card-adaptativo">
                <div class="icone-card-adaptativo" style="background: var(--amarelo-claro); color: #B8860B;">
                    <i class="fa-solid fa-bullseye"></i>
                </div>
                <div class="info-card-adaptativo">
                    <span class="valor-card-adaptativo" style="font-size: 15px;">${planoAtivo.nome}</span>
                    <span class="rotulo-card-adaptativo">${planoAtivo.horas_semana}h/semana • ${planoAtivo.disciplinas.length} disciplinas</span>
                </div>
            </div>
        `;
    }

    container.innerHTML = htmlCards;
}


// ==========================================
// PRIORIDADES RECOMENDADAS
// ==========================================

function renderizarPrioridades(plan) {
    const container = document.getElementById('listaPrioridades');
    if (!container) return;

    const prioridades = plan.prioridades_recomendadas || [];

    if (prioridades.length === 0) {
        container.innerHTML = `
            <div class="vazio-adaptativo">
                <i class="fa-solid fa-inbox"></i>
                <p>Nenhuma prioridade identificada ainda. Responda questões para gerar recomendações.</p>
            </div>
        `;
        return;
    }

    container.innerHTML = prioridades.map((p, idx) => criarCardPrioridade(p, idx)).join('');
}


function criarCardPrioridade(p, idx) {
    const badgeClass = getBadgeClass(p.tipo_prioridade);
    const icone = getIconePrioridade(p.tipo_prioridade);
    const tendenciaHtml = getTendenciaHtml(p);

    return `
        <div class="card-prioridade">
            <div class="cabecalho-prioridade">
                <div class="ranking-prioridade">${idx + 1}</div>
                <div class="info-prioridade">
                    <div class="nome-prioridade">
                        ${p.assunto_nome}
                        <span class="badge-prioridade ${badgeClass}">
                            <i class="fa-solid ${icone}"></i>
                            ${p.rotulo_prioridade}
                        </span>
                    </div>
                    <div class="meta-prioridade">
                        <span><i class="fa-solid fa-book"></i> ${p.disciplina_nome}</span>
                        <span><i class="fa-solid fa-clipboard-list"></i> ${p.total_respostas} respostas</span>
                        ${p.percentual != null ? `<span><i class="fa-solid fa-percent"></i> ${p.percentual}% de acertos</span>` : ''}
                        <span class="confiabilidade-tag ${p.confiabilidade}">
                            <i class="fa-solid ${p.confiabilidade === 'consolidado' ? 'fa-shield-halved' : p.confiabilidade === 'inicial' ? 'fa-seedling' : 'fa-question'}"></i>
                            ${p.confiabilidade === 'consolidado' ? 'Dados consolidados' : p.confiabilidade === 'inicial' ? 'Dados iniciais' : 'Dados insuficientes'}
                        </span>
                    </div>
                </div>
            </div>

            ${p.percentual != null ? `
            <div class="barra-progresso-prioridade">
                <div class="barra-fundo">
                    <div class="barra-preenchimento ${badgeClass}" style="width: ${p.percentual}%;"></div>
                </div>
                <span class="percentual-label">${p.percentual}%</span>
            </div>` : ''}

            <div class="detalhes-prioridade">
                <div class="foco-prioridade">
                    <i class="fa-solid fa-crosshairs"></i>
                    <span><strong>Foco:</strong> ${p.foco_pedagogico}</span>
                </div>
                <div class="motivo-prioridade">
                    <i class="fa-solid fa-circle-info"></i>
                    <span>${p.motivo}</span>
                </div>
                ${tendenciaHtml}
            </div>

            <div class="acoes-prioridade">
                <a href="${p.link_estudo}" class="btn-estudar-prioridade">
                    <i class="fa-solid fa-play"></i>
                    Começar a estudar
                </a>
            </div>
        </div>
    `;
}


function getBadgeClass(tipo) {
    switch (tipo) {
        case 'critico': return 'critico';
        case 'reforco': return 'reforco';
        case 'intermediario': return 'intermediario';
        case 'manutencao': return 'manutencao';
        case 'insuficiente': return 'insuficiente';
        default: return 'insuficiente';
    }
}

function getIconePrioridade(tipo) {
    switch (tipo) {
        case 'critico': return 'fa-circle-exclamation';
        case 'reforco': return 'fa-triangle-exclamation';
        case 'intermediario': return 'fa-circle-half-stroke';
        case 'manutencao': return 'fa-circle-check';
        case 'insuficiente': return 'fa-question-circle';
        default: return 'fa-question-circle';
    }
}

function getTendenciaHtml(p) {
    if (!p.tendencia_evolucao || p.tendencia_evolucao === 'estavel' && !p.explicacao_evolucao) {
        return '';
    }

    let icone = 'fa-minus';
    let classTend = 'estavel';

    if (p.tendencia_evolucao === 'melhoria') {
        icone = 'fa-arrow-trend-up';
        classTend = 'melhoria';
    } else if (p.tendencia_evolucao === 'queda') {
        icone = 'fa-arrow-trend-down';
        classTend = 'queda';
    }

    if (!p.explicacao_evolucao) return '';

    return `
        <div class="tendencia-prioridade ${classTend}">
            <i class="fa-solid ${icone}"></i>
            <span>${p.explicacao_evolucao}</span>
        </div>
    `;
}


// ==========================================
// DISTRIBUIÇÃO DE TEMPO
// ==========================================

function renderizarDistribuicaoTempo(plan) {
    const bloco = document.getElementById('distribuicaoTempo');
    const container = document.getElementById('listaDistribuicao');
    const label = document.getElementById('horasTotalLabel');
    if (!bloco || !container) return;

    const distribuicao = plan.distribuicao_tempo_semanal || [];

    if (distribuicao.length === 0) {
        if (!plan.tem_plano_cadastrado) {
            bloco.style.display = 'block';
            if (label) label.textContent = 'Sem plano cadastrado';
            container.innerHTML = `
                <div class="vazio-adaptativo" style="padding: 1.5rem; text-align: center;">
                    <i class="fa-solid fa-calendar-plus" style="font-size: 26px; color: var(--azul); margin-bottom: 10px;"></i>
                    <p style="margin: 0 0 12px; color: var(--texto); font-weight: 500; font-size: 14px;">
                        Cadastre seu plano de estudos para definir suas horas semanais e receber uma distribuição adaptativa de tempo.
                    </p>
                    <a href="criar-plano.html" class="btn-criar-plano" style="display: inline-flex; text-decoration: none;">
                        <i class="fa-solid fa-plus"></i> Criar plano de estudos
                    </a>
                </div>
            `;
            return;
        }
        bloco.style.display = 'none';
        return;
    }

    bloco.style.display = 'block';

    const totalHoras = plan.horas_semanais_disponiveis || 0;
    if (label) {
        label.textContent = `Total: ${totalHoras}h semanais`;
    }

    container.innerHTML = distribuicao.map(item => {
        const tipo = item.tipo_item;
        const nome = tipo === 'assunto' ? item.assunto_nome : item.disciplina_nome;
        const disc = item.disciplina_nome || '';
        const horas = item.horas_sugeridas || 0;
        const pct = item.percentual_tempo || 0;
        const explicacao = item.explicacao || item.foco_pedagogico || '';
        const link = item.link_estudo || '';

        return `
            <div class="card-distribuicao">
                <div class="info-distribuicao">
                    <div class="nome-distribuicao">
                        ${nome}
                        ${tipo === 'assunto' && disc ? `<span class="disc-tag">${disc}</span>` : ''}
                    </div>
                    <div class="explicacao-distribuicao">${explicacao}</div>
                </div>
                <div class="tempo-distribuicao">
                    <div class="barra-tempo">
                        <div class="barra-tempo-preenchimento" style="width: ${pct}%;"></div>
                    </div>
                    <span class="horas-label">${horas}h</span>
                    <span class="pct-label">(${pct}%)</span>
                </div>
                ${link ? `
                <a href="${link}" class="btn-estudar-distribuicao" title="Começar a estudar ${nome}">
                    <i class="fa-solid fa-play"></i>
                </a>` : ''}
            </div>
        `;
    }).join('');
}


// ==========================================
// BLOCO REFORÇO
// ==========================================

function renderizarBlocoReforco(plan) {
    const bloco = document.getElementById('blocoReforco');
    const container = document.getElementById('listaReforco');
    if (!bloco || !container) return;

    const reforco = plan.assuntos_reforco || [];

    if (reforco.length === 0) {
        bloco.style.display = 'none';
        return;
    }

    bloco.style.display = 'block';
    container.innerHTML = reforco.slice(0, 5).map((p, i) => criarCardPrioridade(p, i)).join('');
}


// ==========================================
// BLOCO DIAGNÓSTICO
// ==========================================

function renderizarBlocoDiagnostico(plan) {
    const bloco = document.getElementById('blocoDiagnostico');
    const container = document.getElementById('listaDiagnostico');
    if (!bloco || !container) return;

    const pendentes = plan.assuntos_diagnostico_pendente || [];

    // Mostrar apenas os 8 mais relevantes (quem já tem alguma resposta primeiro)
    const topPendentes = pendentes
        .sort((a, b) => b.total_respostas - a.total_respostas)
        .slice(0, 8);

    if (topPendentes.length === 0) {
        bloco.style.display = 'none';
        return;
    }

    bloco.style.display = 'block';

    container.innerHTML = topPendentes.map(p => `
        <div class="card-diagnostico-pendente">
            <div class="info-diagnostico-pendente">
                <div class="nome-diagnostico-pendente">
                    <i class="fa-solid fa-stethoscope"></i>
                    ${p.assunto_nome}
                </div>
                <div class="meta-diagnostico-pendente">
                    <span><i class="fa-solid fa-book"></i> ${p.disciplina_nome}</span>
                    <span><i class="fa-solid fa-clipboard-list"></i> ${p.total_respostas} ${p.total_respostas === 1 ? 'resposta' : 'respostas'}</span>
                </div>
            </div>
            <a href="${p.link_estudo}" class="btn-diagnosticar" title="Praticar ${p.assunto_nome}">
                <i class="fa-solid fa-play"></i>
                Praticar
            </a>
        </div>
    `).join('');
}


// ==========================================
// INICIAR
// ==========================================

carregarPlanos();
carregarPlanejamentoAdaptativo();