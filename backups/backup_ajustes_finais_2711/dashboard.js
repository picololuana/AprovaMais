
function getCsrfToken() {
    const match = document.cookie.match(/(?:^|;\s*)XSRF-TOKEN=([^;]+)/);
    if (match) return decodeURIComponent(match[1]);
    return sessionStorage.getItem('csrfToken') || localStorage.getItem('csrfToken') || '';
}

function fetchAutenticado(url, extra = {}) {
    const metodo = (extra.method || 'GET').toUpperCase();
    const csrf = getCsrfToken();
    const headers = {
        'Content-Type': 'application/json',
        ...(csrf && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(metodo) ? { 'X-CSRF-Token': csrf } : {}),
        ...(extra.headers || {})
    };
    return fetch(url, {
        credentials: 'include',
        ...extra,
        headers
    });
}

// ==========================================
// MÓDULO DO DASHBOARD & CALENDÁRIO COM CONTAGEM REGRESSIVA
// ==========================================

const DIAS_SEMANA_EXTENSO = [
    'domingo',
    'segunda-feira',
    'terça-feira',
    'quarta-feira',
    'quinta-feira',
    'sexta-feira',
    'sábado'
];

const NOMES_MESES = [
    'janeiro',
    'fevereiro',
    'março',
    'abril',
    'maio',
    'junho',
    'julho',
    'agosto',
    'setembro',
    'outubro',
    'novembro',
    'dezembro'
];

// Estado do calendário no fuso local do navegador
const dataHoje = new Date();
let anoVisualizado = dataHoje.getFullYear();
let mesVisualizado = dataHoje.getMonth(); // 0 a 11

function normalizarTipo(tipo) {
    if (!tipo) return 'estudante';
    const t = String(tipo).trim().toLowerCase();
    if (t === 'admin' || t === 'administrador') return 'admin';
    if (t === 'professor') return 'professor';
    if (t === 'monitor') return 'monitor';
    return 'estudante';
}

/**
 * Valida sessão ativa no servidor e garante que o usuário seja estudante.
 * Redireciona usuários sem sessão para login e outros perfis para seus respectivos painéis.
 */
async function verificarAcessoDashboard() {
    try {
        const resp = await fetchAutenticado('http://localhost:3000/api/auth/sessao');
        if (!resp.ok) {
            localStorage.removeItem('usuario');
            localStorage.removeItem('usuario_display');
            window.location.href = 'login.html?perfil=estudante';
            return null;
        }

        const dados = await resp.json();
        if (!dados.sucesso || !dados.usuario) {
            localStorage.removeItem('usuario');
            localStorage.removeItem('usuario_display');
            window.location.href = 'login.html?perfil=estudante';
            return null;
        }

        const tipoReal = normalizarTipo(dados.usuario.tipo);

        // Se o usuário autenticado for de outro perfil, redireciona ao painel adequado
        if (tipoReal !== 'estudante') {
            if (tipoReal === 'professor' || tipoReal === 'monitor') {
                window.location.href = 'painel-professor.html';
            } else if (tipoReal === 'admin') {
                window.location.href = 'painel-admin.html';
            } else {
                window.location.href = 'index.html';
            }
            return null;
        }

        const usuario = dados.usuario;
        localStorage.setItem('usuario', JSON.stringify(usuario));
        localStorage.setItem('usuario_display', JSON.stringify(usuario));
        if (dados.csrfToken) {
            sessionStorage.setItem('csrfToken', dados.csrfToken);
        }

        return usuario;
    } catch (e) {
        console.error('Erro ao verificar sessão do estudante:', e);
        window.location.href = 'login.html?perfil=estudante';
        return null;
    }
}

/**
 * Inicialização do Dashboard ao carregar
 */
async function inicializarDashboard() {
    const usuario = await verificarAcessoDashboard();
    if (!usuario) return;

    // ==========================================
    // MOSTRAR DADOS DO USUÁRIO
    // ==========================================
    const elNomeUsuario = document.getElementById('nomeUsuario');
    if (elNomeUsuario && usuario.nome) elNomeUsuario.textContent = usuario.nome;

    const elNomeTopo = document.getElementById('nomeTopo');
    if (elNomeTopo && usuario.nome) elNomeTopo.textContent = usuario.nome;

    const elObjetivoUsuario = document.getElementById('objetivoUsuario');
    if (elObjetivoUsuario) elObjetivoUsuario.textContent = usuario.objetivo || 'ENEM';

    const elObjetivoResumo = document.getElementById('objetivoResumo');
    if (elObjetivoResumo) elObjetivoResumo.textContent = usuario.objetivo || 'ENEM';

    // ==========================================
    // INICIALIZAR CALENDÁRIO COM CONTAGEM REGRESSIVA
    // ==========================================
    inicializarCalendario(usuario);

    // ==========================================
    // BOTÃO SAIR
    // ==========================================
    const btnSair = document.getElementById('btnSair');
    if (btnSair) {
        btnSair.addEventListener('click', async function () {
            try {
                await fetchAutenticado('http://localhost:3000/api/auth/logout', { method: 'POST' });
            } catch (_) {}
            localStorage.removeItem('usuario');
            localStorage.removeItem('usuario_display');
            sessionStorage.removeItem('csrfToken');
            window.location.href = 'index.html';
        });
    }

    // ==========================================
    // SUPORTE E SUGESTÕES DO ESTUDANTE
    // ==========================================
    const modalSuporte = document.getElementById('modalSuporteEstudante');
    const btnAbrirSuporte = document.getElementById('btnAbrirSuporte');
    const btnFecharSuporte = document.getElementById('btnFecharSuporte');
    const btnCancelarSuporte = document.getElementById('btnCancelarSuporte');
    const formSuporte = document.getElementById('formSuporteEstudante');
    const suporteStatusMsg = document.getElementById('suporteStatusMsg');

    if (btnAbrirSuporte && modalSuporte) {
        btnAbrirSuporte.addEventListener('click', (e) => {
            e.preventDefault();
            modalSuporte.style.display = 'flex';
            if (formSuporte) formSuporte.reset();
            if (suporteStatusMsg) suporteStatusMsg.style.display = 'none';
        });
    }

    const fecharModalSuporte = () => {
        if (modalSuporte) modalSuporte.style.display = 'none';
    };
    if (btnFecharSuporte) btnFecharSuporte.addEventListener('click', fecharModalSuporte);
    if (btnCancelarSuporte) btnCancelarSuporte.addEventListener('click', fecharModalSuporte);

    if (formSuporte) {
        formSuporte.addEventListener('submit', async (e) => {
            e.preventDefault();
            const tipo = document.getElementById('suporteTipo').value;
            const titulo = document.getElementById('suporteTitulo').value.trim();
            const mensagem = document.getElementById('suporteMensagem').value.trim();

            if (!titulo || !mensagem) return;

            try {
                const res = await fetchAutenticado('http://localhost:3000/api/usuarios/suporte', {
                    method: 'POST',
                    body: JSON.stringify({ tipo, titulo, mensagem })
                });
                const data = await res.json();
                if (!res.ok || !data.sucesso) throw new Error(data.mensagem || 'Erro ao enviar');

                if (suporteStatusMsg) {
                    suporteStatusMsg.style.display = 'block';
                    suporteStatusMsg.style.color = '#059669';
                    suporteStatusMsg.textContent = 'Mensagem enviada com sucesso à equipe!';
                }
                setTimeout(() => {
                    fecharModalSuporte();
                }, 1200);
            } catch (err) {
                if (suporteStatusMsg) {
                    suporteStatusMsg.style.display = 'block';
                    suporteStatusMsg.style.color = '#dc2626';
                    suporteStatusMsg.textContent = err.message || 'Erro ao enviar mensagem.';
                }
            }
        });
    }

    // ==========================================
    // BADGE DE XP NO TOPO
    // ==========================================
    if (usuario.id) {
        fetchAutenticado('http://localhost:3000/api/usuarios/xp')
            .then(r => r.json())
            .then(dados => {
                const el = document.getElementById('xpTopoValor');
                if (el && dados.sucesso) {
                    el.textContent = `Nv.${dados.nivel} · ${dados.xp_total.toLocaleString('pt-BR')} XP`;
                }
            })
            .catch(() => {}); // badge é visual — silencia erros
    }
}

/**
 * Inicializa a data atual no cabeçalho, eventos e renderizações do calendário
 */
function inicializarCalendario(usuario) {
    atualizarDataAtualCabecalho();
    renderizarCalendario();
    atualizarContadorObjetivo(usuario);

    const btnAnterior = document.getElementById('btnMesAnterior');
    const btnProximo = document.getElementById('btnProximoMes');

    if (btnAnterior && !btnAnterior.dataset.configurado) {
        btnAnterior.dataset.configurado = 'true';
        btnAnterior.addEventListener('click', (e) => {
            e.preventDefault();
            mudarMes(-1);
        });
    }

    if (btnProximo && !btnProximo.dataset.configurado) {
        btnProximo.dataset.configurado = 'true';
        btnProximo.addEventListener('click', (e) => {
            e.preventDefault();
            mudarMes(1);
        });
    }
}

/**
 * Exibe a data de hoje por extenso no topo do card
 * Exemplo: "quinta-feira, 24 de setembro"
 */
function atualizarDataAtualCabecalho() {
    const elDataAtual = document.getElementById('dataAtualExtenso');
    if (!elDataAtual) return;

    const hoje = new Date();
    const diaSemana = DIAS_SEMANA_EXTENSO[hoje.getDay()];
    const diaMes = hoje.getDate();
    const mesNome = NOMES_MESES[hoje.getMonth()];

    elDataAtual.textContent = `${diaSemana}, ${diaMes} de ${mesNome}`;
}

/**
 * Altera o mês visualizado para frente (+1) ou para trás (-1)
 */
function mudarMes(direcao) {
    mesVisualizado += direcao;

    if (mesVisualizado < 0) {
        mesVisualizado = 11;
        anoVisualizado--;
    } else if (mesVisualizado > 11) {
        mesVisualizado = 0;
        anoVisualizado++;
    }

    renderizarCalendario();
}

/**
 * Monta e exibe a grade do mês visualizado (DOM a SÁB)
 */
function renderizarCalendario() {
    const tituloEl = document.getElementById('tituloMesAno');
    const gridEl = document.getElementById('gridDiasCalendario');

    if (!tituloEl || !gridEl) return;

    // Atualizar título do mês e ano em minúsculo: "setembro de 2026"
    tituloEl.textContent = `${NOMES_MESES[mesVisualizado]} de ${anoVisualizado}`;

    // Primeiro dia do mês visualizado
    const primeiroDia = new Date(anoVisualizado, mesVisualizado, 1);
    // Domingo = 0, Segunda = 1, ..., Sábado = 6
    const diaSemanaInicio = primeiroDia.getDay();

    // Último dia do mês visualizado
    const ultimoDia = new Date(anoVisualizado, mesVisualizado + 1, 0);
    const totalDiasMes = ultimoDia.getDate();

    // Último dia do mês anterior
    const ultimoDiaMesAnterior = new Date(anoVisualizado, mesVisualizado, 0);
    const totalDiasMesAnterior = ultimoDiaMesAnterior.getDate();

    // Identificação do dia de hoje para destaque
    const agora = new Date();
    const ehMesAnoAtual = (agora.getFullYear() === anoVisualizado && agora.getMonth() === mesVisualizado);
    const diaHoje = agora.getDate();

    gridEl.innerHTML = '';

    // 1. Preenchimento dos dias finais do mês anterior
    for (let i = diaSemanaInicio - 1; i >= 0; i--) {
        const span = document.createElement('span');
        span.className = 'calendario-dia calendario-dia-fora';
        span.textContent = totalDiasMesAnterior - i;
        gridEl.appendChild(span);
    }

    // 2. Preenchimento dos dias do mês visualizado
    for (let dia = 1; dia <= totalDiasMes; dia++) {
        const span = document.createElement('span');
        span.className = 'calendario-dia';
        span.textContent = dia;

        if (ehMesAnoAtual && dia === diaHoje) {
            span.classList.add('calendario-hoje');
        }

        gridEl.appendChild(span);
    }

    // 3. Preenchimento dos dias do próximo mês para completar a grade de 5 ou 6 semanas
    const totalExibidos = diaSemanaInicio + totalDiasMes;
    const totalCelulasGrade = totalExibidos > 35 ? 42 : 35;
    const diasRestantes = totalCelulasGrade - totalExibidos;

    for (let dia = 1; dia <= diasRestantes; dia++) {
        const span = document.createElement('span');
        span.className = 'calendario-dia calendario-dia-fora';
        span.textContent = dia;
        gridEl.appendChild(span);
    }
}

/**
 * Atualiza o bloco de contagem regressiva para o vestibular do estudante
 */
function atualizarContadorObjetivo(usuario) {
    const contadorEl = document.getElementById('contadorObjetivo');
    if (!contadorEl) return;

    const objetivo = (usuario && usuario.objetivo) ? String(usuario.objetivo).trim() : 'ENEM';
    const ehEnem = objetivo.toUpperCase().includes('ENEM');

    if (!ehEnem) {
        contadorEl.innerHTML = `
            <div class="contador-cabecalho">
                <span class="icone-alvo">
                    <i class="fa-solid fa-bullseye"></i>
                </span>
                <strong>Seu objetivo: ${escaparHtml(objetivo || 'Não definido')}</strong>
            </div>
            <p class="contador-mensagem-aviso">
                Defina a data do seu vestibular para acompanhar a contagem regressiva.
            </p>
        `;
        return;
    }

    // Datas oficiais do ENEM 2026 (calculadas no fuso horário local)
    // 1º dia: 08/11/2026
    // 2º dia: 15/11/2026
    const agora = new Date();
    const hojeZeroHora = new Date(agora.getFullYear(), agora.getMonth(), agora.getDate());
    const dataEnemDia1 = new Date(2026, 10, 8); // Novembro é índice 10
    const dataEnemDia2 = new Date(2026, 10, 15);

    const msPorDia = 1000 * 60 * 60 * 24;
    const diffDiasDia1 = Math.round((dataEnemDia1.getTime() - hojeZeroHora.getTime()) / msPorDia);
    const diffDiasDia2 = Math.round((dataEnemDia2.getTime() - hojeZeroHora.getTime()) / msPorDia);

    let blocoCentralHtml = '';

    if (diffDiasDia1 > 0) {
        // Antes do 1º dia
        const textoDia = diffDiasDia1 === 1 ? 'DIA' : 'DIAS';
        const rotulo = diffDiasDia1 === 1 ? 'Falta' : 'Faltam';
        blocoCentralHtml = `
            <div class="contador-destaque-bloco">
                <span class="contador-rotulo">${rotulo}</span>
                <div class="contador-numero-container">
                    <span class="contador-numero-valor">${diffDiasDia1}</span>
                    <span class="contador-numero-texto">${textoDia}</span>
                </div>
                <span class="contador-subtexto">para o 1º dia</span>
            </div>
        `;
    } else if (diffDiasDia1 === 0) {
        // Hoje é o 1º dia
        blocoCentralHtml = `
            <div class="contador-destaque-bloco">
                <div class="contador-numero-container">
                    <span class="contador-numero-texto" style="font-size: 20px; color: var(--azul);">HOJE</span>
                </div>
                <span class="contador-subtexto" style="font-size: 14px; color: var(--azul-escuro);">1º dia do ENEM</span>
            </div>
        `;
    } else if (diffDiasDia2 > 0) {
        // Passou o 1º dia, mas falta para o 2º dia
        const textoDia = diffDiasDia2 === 1 ? 'DIA' : 'DIAS';
        const rotulo = diffDiasDia2 === 1 ? 'Falta' : 'Faltam';
        blocoCentralHtml = `
            <div class="contador-destaque-bloco">
                <span class="contador-rotulo">${rotulo}</span>
                <div class="contador-numero-container">
                    <span class="contador-numero-valor">${diffDiasDia2}</span>
                    <span class="contador-numero-texto">${textoDia}</span>
                </div>
                <span class="contador-subtexto">para o 2º dia</span>
            </div>
        `;
    } else if (diffDiasDia2 === 0) {
        // Hoje é o 2º dia
        blocoCentralHtml = `
            <div class="contador-destaque-bloco">
                <div class="contador-numero-container">
                    <span class="contador-numero-texto" style="font-size: 20px; color: var(--azul);">HOJE</span>
                </div>
                <span class="contador-subtexto" style="font-size: 14px; color: var(--azul-escuro);">2º dia do ENEM</span>
            </div>
        `;
    } else {
        // Depois do 2º dia
        blocoCentralHtml = `
            <div class="contador-destaque-bloco">
                <div class="contador-numero-container">
                    <span class="contador-numero-texto" style="color: #2E7D32; font-size: 18px;">CONCLUÍDO</span>
                </div>
                <span class="contador-subtexto" style="color: var(--cinza);">Prova concluída</span>
            </div>
        `;
    }

    contadorEl.innerHTML = `
        <div class="contador-cabecalho">
            <span class="icone-alvo">
                <i class="fa-solid fa-bullseye"></i>
            </span>
            <strong>ENEM 2026</strong>
        </div>

        ${blocoCentralHtml}

        <div class="contador-datas-enem">
            <div class="contador-linha-data">
                <span><i class="fa-regular fa-calendar"></i> 1º dia:</span>
                <strong>08/11/2026</strong>
            </div>
            <div class="contador-linha-data">
                <span><i class="fa-regular fa-calendar-check"></i> 2º dia:</span>
                <strong>15/11/2026</strong>
            </div>
        </div>
    `;
}

function escaparHtml(texto) {
    if (texto === undefined || texto === null) return '';
    return String(texto)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}

// Inicializar na carga da página
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', inicializarDashboard);
} else {
    inicializarDashboard();
}