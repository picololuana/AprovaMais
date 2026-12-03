// ============================================================
// diagnostico.js — Lógica de Diagnóstico Dinâmico do Aprova+
// ============================================================
// Conecta a tela de diagnóstico aos dados reais de respostas
// armazenadas no banco JSON e calculadas pelo backend.
// ============================================================

const API_BASE = 'http://localhost:3000/api/usuarios';

const usuarioSalvo = localStorage.getItem('usuario');

if (!usuarioSalvo) {
    window.location.href = 'login.html';
} else {
    const usuario = JSON.parse(usuarioSalvo);
    const container = document.getElementById('containerDiagnostico');

    async function carregarDiagnostico() {
        if (!container) return;

        // Estado inicial de carregamento
        container.innerHTML = `
            <div class="card-desempenho" style="justify-content: center; padding: 40px; text-align: center;">
                <div>
                    <i class="fa-solid fa-spinner fa-spin" style="font-size: 28px; color: var(--azul); margin-bottom: 12px;"></i>
                    <p style="color: var(--cinza); font-size: 15px;">Analisando seu histórico de estudos e calculando diagnóstico...</p>
                </div>
            </div>
        `;

        try {
            const resposta = await fetch(`${API_BASE}/desempenho/${usuario.id}`);
            const dados = await resposta.json();

            if (!dados.sucesso || !dados.desempenho) {
                throw new Error('Não foi possível carregar o diagnóstico.');
            }

            renderizarDiagnostico(dados.desempenho);

        } catch (erro) {
            console.error('Erro ao carregar diagnóstico:', erro);

            container.innerHTML = `
                <div class="mensagem-desempenho">
                    <i class="fa-solid fa-circle-exclamation" style="color: #EF4444;"></i>
                    <div>
                        <h2>Não foi possível carregar o diagnóstico</h2>
                        <p>Ocorreu uma falha na comunicação com o servidor. Verifique sua conexão e tente novamente.</p>
                        <button type="button" class="btn-voltar" id="btnTentarNovamente" style="margin-top: 14px; cursor: pointer;">
                            <i class="fa-solid fa-rotate-right"></i> Tentar novamente
                        </button>
                    </div>
                </div>
            `;

            const btnTentar = document.getElementById('btnTentarNovamente');
            if (btnTentar) {
                btnTentar.addEventListener('click', carregarDiagnostico);
            }
        }
    }

    function renderizarDiagnostico(desempenho) {
        container.innerHTML = '';

        const total = desempenho.total_questoes || 0;
        const acertos = desempenho.acertos || 0;
        const erros = desempenho.erros || 0;
        const percentual = desempenho.percentual || 0;
        const temDadosSuficientes = desempenho.tem_dados_suficientes;

        // CENÁRIO 1: Usuário ainda não respondeu nenhuma questão
        if (total === 0) {
            container.innerHTML = `
                <div class="mensagem-desempenho">
                    <i class="fa-solid fa-bullseye"></i>
                    <div>
                        <h2>Estamos conhecendo seu desempenho</h2>
                        <p>
                            Você ainda não respondeu nenhuma questão. Comece seus estudos respondendo questões
                            de diferentes disciplinas para que o Aprova+ consiga identificar seus pontos fortes
                            e os assuntos que precisam de mais atenção.
                        </p>
                        <a href="estudar.html" class="btn-voltar" style="margin-top: 16px; display: inline-flex;">
                            <i class="fa-solid fa-book-open"></i> Começar a responder questões
                        </a>
                    </div>
                </div>

                <div class="card-desempenho">
                    <div class="icone-desempenho">
                        <i class="fa-solid fa-chart-line"></i>
                    </div>
                    <div>
                        <span>Como funciona o diagnóstico adaptativo?</span>
                        <p>
                            Cada resposta sua é registrada e analisada por assunto e por disciplina.
                            O sistema mapeia automaticamente os conteúdos em que você já tem bom domínio
                            e aqueles que exigem maior dedicação e reforço.
                        </p>
                    </div>
                </div>
            `;
            return;
        }

        // CENÁRIO 2: O estudante já respondeu questões
        let html = '';

        // 1. AVISO INICIAL (se respondeu menos de 3 questões no total)
        if (!temDadosSuficientes) {
            html += `
                <div class="mensagem-desempenho" style="margin-bottom: 20px;">
                    <i class="fa-solid fa-lightbulb"></i>
                    <div>
                        <h2>Estamos conhecendo seu desempenho</h2>
                        <p>
                            Você respondeu <strong>${total} questão(ões)</strong> até o momento.
                            Continue respondendo mais questões para que o Aprova+ consiga identificar
                            com maior precisão seus pontos fortes e os assuntos que precisam de reforço.
                        </p>
                    </div>
                </div>
            `;
        }

        // 2. CARD DE DESTAQUE GERAL E INDICADORES
        html += `
            <div class="card-desempenho destaque">
                <div class="icone-desempenho">
                    <i class="fa-solid fa-bullseye"></i>
                </div>
                <div>
                    <span>Aproveitamento geral consolidado</span>
                    <strong>${percentual}%</strong>
                </div>
            </div>

            <div class="cards-indicadores" style="margin-bottom: 24px;">
                <div class="card-desempenho">
                    <div class="icone-desempenho">
                        <i class="fa-solid fa-book"></i>
                    </div>
                    <div>
                        <span>Questões respondidas</span>
                        <strong>${total}</strong>
                    </div>
                </div>

                <div class="card-desempenho">
                    <div class="icone-desempenho" style="background: #ECFDF5; color: #059669;">
                        <i class="fa-solid fa-check"></i>
                    </div>
                    <div>
                        <span>Acertos</span>
                        <strong style="color: #059669;">${acertos}</strong>
                    </div>
                </div>

                <div class="card-desempenho">
                    <div class="icone-desempenho" style="background: #FEF2F2; color: #DC2626;">
                        <i class="fa-solid fa-xmark"></i>
                    </div>
                    <div>
                        <span>Erros</span>
                        <strong style="color: #DC2626;">${erros}</strong>
                    </div>
                </div>
            </div>
        `;

        // 3. SEÇÃO ADAPTATIVA: PONTOS FORTES E PONTOS DE ATENÇÃO
        const pontosFortes = desempenho.pontos_fortes || [];
        const pontosAtencao = desempenho.pontos_atencao || [];

        html += `
            <div class="grid-diagnostico-duplo">
                <!-- COLUNA 1: PONTOS FORTES -->
                <div class="card-bloco-diagnostico">
                    <div class="topo-bloco-diagnostico fortes">
                        <h2>
                            <i class="fa-solid fa-circle-check"></i>
                            Pontos Fortes
                        </h2>
                        <span class="badge-diag dominio">${pontosFortes.length} identificado(s)</span>
                    </div>

                    <div class="lista-itens-diagnostico">
                        ${renderizarListaPontos(pontosFortes, 'fortes')}
                    </div>
                </div>

                <!-- COLUNA 2: PONTOS DE ATENÇÃO -->
                <div class="card-bloco-diagnostico">
                    <div class="topo-bloco-diagnostico atencao">
                        <h2>
                            <i class="fa-solid fa-triangle-exclamation"></i>
                            Pontos de Atenção
                        </h2>
                        <span class="badge-diag ${pontosAtencao.length > 0 ? 'critico' : 'dominio'}">
                            ${pontosAtencao.length} identificado(s)
                        </span>
                    </div>

                    <div class="lista-itens-diagnostico">
                        ${renderizarListaPontos(pontosAtencao, 'atencao')}
                    </div>
                </div>
            </div>
        `;

        // 4. DESEMPENHO DETALHADO POR DISCIPLINA
        const disciplinas = desempenho.disciplinas || [];

        if (disciplinas.length > 0) {
            html += `
                <div class="card-bloco-diagnostico">
                    <div class="topo-bloco-diagnostico disciplinas">
                        <h2>
                            <i class="fa-solid fa-chart-pie"></i>
                            Desempenho por Disciplina
                        </h2>
                        <span style="font-size: 13px; color: var(--cinza); font-weight: 500;">
                            ${disciplinas.length} matéria(s) estudada(s)
                        </span>
                    </div>

                    <div class="lista-itens-diagnostico">
                        ${disciplinas.map(disc => renderizarCardDisciplina(disc)).join('')}
                    </div>
                </div>
            `;
        }

        // 5. ASSUNTOS COM POUCOS DADOS (se houver algum com total < 3)
        const insuficientes = desempenho.dados_insuficientes || [];
        if (insuficientes.length > 0) {
            html += `
                <div class="mensagem-desempenho" style="background: #F9FAFB; border-color: #E5E7EB;">
                    <i class="fa-solid fa-clock-rotate-left" style="color: #6B7280;"></i>
                    <div>
                        <h2 style="color: #374151; font-size: 16px;">Assuntos em fase inicial de avaliação</h2>
                        <p style="color: #6B7280; font-size: 13px; margin-bottom: 8px;">
                            Os seguintes conteúdos possuem menos de 3 questões respondidas e ainda necessitam de mais dados para um diagnóstico confiável:
                        </p>
                        <div style="display: flex; flex-wrap: wrap; gap: 8px;">
                            ${insuficientes.map(a => `
                                <span class="badge-diag insuficiente">
                                    ${a.nome} (${a.total} q - ${a.percentual}%)
                                </span>
                            `).join('')}
                        </div>
                    </div>
                </div>
            `;
        }

        container.innerHTML = html;
    }

    // Auxiliar: renderiza itens da lista de pontos fortes ou pontos de atenção
    function renderizarListaPontos(lista, tipo) {
        if (!lista || lista.length === 0) {
            if (tipo === 'fortes') {
                return `
                    <div class="item-vazio-diag">
                        <i class="fa-solid fa-award" style="font-size: 24px; color: var(--cinza); opacity: 0.5; margin-bottom: 8px; display: block;"></i>
                        Continue resolvendo questões com alto aproveitamento para registrar seus pontos fortes aqui.
                    </div>
                `;
            } else {
                return `
                    <div class="item-vazio-diag">
                        <i class="fa-solid fa-shield-heart" style="font-size: 24px; color: #10B981; margin-bottom: 8px; display: block;"></i>
                        Nenhum ponto crítico identificado até o momento! Você está mantendo um rendimento consistente.
                    </div>
                `;
            }
        }

        return lista.map(item => {
            const nivelClass = item.nivel || 'reforco';
            const iconeBadge = tipo === 'fortes'
                ? '<i class="fa-solid fa-star"></i>'
                : '<i class="fa-solid fa-triangle-exclamation"></i>';

            return `
                <div class="item-diagnostico">
                    <div class="item-info">
                        <div class="item-info-nome">
                            ${item.nome}
                        </div>
                        <div class="item-info-meta">
                            <span><i class="fa-solid fa-book"></i> ${item.disciplina_nome}</span>
                            <span>•</span>
                            <span>${item.total} questões</span>
                            <span>•</span>
                            <span>${item.acertos} acertos / ${item.erros} erros</span>
                        </div>
                        <div class="barra-diag-fundo">
                            <div class="barra-diag-preenchimento ${nivelClass}" style="width: ${item.percentual}%;"></div>
                        </div>
                    </div>

                    <div class="item-stats">
                        <span class="item-percentual">${item.percentual}%</span>
                        <span class="badge-diag ${nivelClass}">
                            ${iconeBadge} ${item.classificacao}
                        </span>
                    </div>
                </div>
            `;
        }).join('');
    }

    // Auxiliar: renderiza card de uma disciplina com seus respectivos assuntos
    function renderizarCardDisciplina(disc) {
        const nivelClass = disc.nivel || 'desenvolvimento';
        const assuntos = disc.assuntos || [];

        return `
            <div style="background: var(--branco); border: 1px solid var(--cinza-claro); border-radius: 14px; padding: 18px; margin-bottom: 14px;">
                <div style="display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 8px;">
                    <div>
                        <h3 style="margin: 0; color: var(--azul-escuro); font-size: 17px; font-weight: 700;">
                            ${disc.nome}
                        </h3>
                        <p style="margin: 4px 0 0; color: var(--cinza); font-size: 13px;">
                            ${disc.total} questões respondidas • ${disc.acertos} acertos • ${disc.erros} erros
                        </p>
                    </div>

                    <div style="text-align: right;">
                        <span style="font-size: 22px; font-weight: 700; color: var(--azul-escuro);">
                            ${disc.percentual}%
                        </span>
                        <div>
                            <span class="badge-diag ${nivelClass}">${disc.classificacao}</span>
                        </div>
                    </div>
                </div>

                <div class="barra-diag-fundo" style="margin-bottom: 16px;">
                    <div class="barra-diag-preenchimento ${nivelClass}" style="width: ${disc.percentual}%;"></div>
                </div>

                <!-- LISTA DE ASSUNTOS DESTA DISCIPLINA -->
                ${assuntos.length > 0 ? `
                    <div style="background: var(--cinza-fundo); border-radius: 10px; padding: 12px 14px;">
                        <h4 style="margin: 0 0 10px; color: var(--azul-escuro); font-size: 13px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.5px;">
                            Assuntos avaliados em ${disc.nome}:
                        </h4>
                        <div style="display: flex; flex-direction: column; gap: 8px;">
                            ${assuntos.map(a => renderizarLinhaAssunto(a)).join('')}
                        </div>
                    </div>
                ` : ''}
            </div>
        `;
    }

    // Auxiliar: renderiza linha de assunto dentro da disciplina
    function renderizarLinhaAssunto(assunto) {
        const nivelClass = assunto.confiabilidade === 'insuficiente' ? 'insuficiente' : assunto.nivel;

        return `
            <div style="display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 8px 10px; background: var(--branco); border: 1px solid var(--cinza-claro); border-radius: 8px; font-size: 13px;">
                <div style="flex: 1; min-width: 0;">
                    <strong style="color: var(--azul-escuro); display: block; font-weight: 600;">
                        ${assunto.nome}
                    </strong>
                    <span style="color: var(--cinza); font-size: 12px;">
                        ${assunto.total} questão(ões) • ${assunto.acertos} acerto(s)
                    </span>
                </div>

                <div style="display: flex; align-items: center; gap: 12px;">
                    <strong style="color: var(--azul-escuro); font-size: 14px;">
                        ${assunto.percentual}%
                    </strong>
                    <span class="badge-diag ${nivelClass}">
                        ${assunto.classificacao}
                    </span>
                </div>
            </div>
        `;
    }

    // Carrega o diagnóstico ao iniciar
    carregarDiagnostico();
}
