// frontend/js/gamificacao.js — Dashboard de Gamificação do Aprova+

const API_BASE = 'http://localhost:3000/api/usuarios';

let usuario = null;

// ============================================================
// INICIALIZAÇÃO
// ============================================================

document.addEventListener('DOMContentLoaded', () => {
    const salvo = localStorage.getItem('usuario');
    if (!salvo) { window.location.href = 'login.html'; return; }

    try { usuario = JSON.parse(salvo); } catch { window.location.href = 'login.html'; return; }

    const el = document.getElementById('nomeTopo');
    if (el && usuario.nome) el.textContent = usuario.nome;

    document.getElementById('btnSair')?.addEventListener('click', () => {
        localStorage.removeItem('usuario');
        window.location.href = 'login.html';
    });

    carregarTudo();
});

async function carregarTudo() {
    await Promise.all([carregarXpNivel(), carregarMissoes(), carregarConquistas()]);
}

// ============================================================
// XP E NÍVEL
// ============================================================

async function carregarXpNivel() {
    const card = document.getElementById('cardXpNivel');
    if (!card) return;

    try {
        const resp = await fetch(`${API_BASE}/xp/${usuario.id}`);
        const dados = await resp.json();

        if (!dados.sucesso) throw new Error(dados.mensagem || 'Erro');

        card.innerHTML = `
            <div class="xp-nivel-conteudo">
                <div class="xp-nivel-esquerda">
                    <div class="xp-nivel-badge">
                        <span class="xp-nivel-numero">${dados.nivel}</span>
                    </div>
                    <div class="xp-nivel-info">
                        <strong class="xp-nivel-nome">${dados.nome}</strong>
                        <span class="xp-nivel-total">${dados.xp_total.toLocaleString('pt-BR')} XP total</span>
                        ${dados.proximo_nivel ? `<small class="xp-proximo">Próximo: ${dados.proximo_nivel}</small>` : '<small style="color:#2E7D32;">🏆 Nível máximo!</small>'}
                    </div>
                </div>
                <div class="xp-barra-container">
                    <div class="xp-barra-topo">
                        <span>XP no nível</span>
                        <span>${dados.xp_no_nivel.toLocaleString('pt-BR')} / ${dados.xp_para_proximo ? dados.xp_para_proximo.toLocaleString('pt-BR') : '—'}</span>
                    </div>
                    <div class="xp-barra-fundo">
                        <div class="xp-barra-fill" style="width: ${dados.percentual_nivel}%;"></div>
                    </div>
                    <small style="color: var(--cinza);">${dados.percentual_nivel}% do nível ${dados.nivel}</small>
                </div>
            </div>
        `;
    } catch (err) {
        console.error('[gamificacao] Erro ao carregar XP:', err);
        card.innerHTML = `<p style="color:var(--cinza); padding:16px;">Não foi possível carregar seu XP. <button onclick="carregarXpNivel()" class="btn-outline btn-sm">Tentar novamente</button></p>`;
    }
}

// ============================================================
// MISSÕES
// ============================================================

async function carregarMissoes() {
    const lista = document.getElementById('listaMissoes');
    if (!lista) return;

    try {
        const resp = await fetch(`${API_BASE}/missoes/${usuario.id}`);
        const dados = await resp.json();

        if (!dados.sucesso) throw new Error(dados.mensagem || 'Erro');

        const missoes = dados.missoes || [];
        if (missoes.length === 0) {
            lista.innerHTML = '<p style="color:var(--cinza);padding:12px;">Nenhuma missão disponível.</p>';
            return;
        }

        lista.innerHTML = missoes.map(m => {
            const pct = Math.min(100, Math.round((m.progresso_atual / m.meta) * 100));
            const tipo = m.tipo === 'semanal' ? '🗓️ Semanal' : '☀️ Diária';
            return `
                <div class="card-missao ${m.concluida ? 'missao-concluida' : ''}">
                    <div class="missao-icone">${m.icone}</div>
                    <div class="missao-info">
                        <div class="missao-titulo-linha">
                            <strong>${m.titulo}</strong>
                            <span class="missao-tipo-badge">${tipo}</span>
                        </div>
                        <p class="missao-descricao">${m.descricao}</p>
                        <div class="missao-progresso-barra">
                            <div class="missao-barra-fill" style="width: ${pct}%;"></div>
                        </div>
                        <div class="missao-rodape">
                            <span>${m.progresso_atual} / ${m.meta}</span>
                            <span class="missao-xp">+${m.xp_recompensa} XP ${m.concluida ? (m.xp_recebido ? '✅' : '🎁') : ''}</span>
                        </div>
                    </div>
                </div>
            `;
        }).join('');
    } catch (err) {
        console.error('[gamificacao] Erro ao carregar missões:', err);
        lista.innerHTML = '<p style="color:var(--cinza);padding:12px;">Não foi possível carregar as missões.</p>';
    }
}

// ============================================================
// CONQUISTAS
// ============================================================

async function carregarConquistas() {
    const grade = document.getElementById('listaConquistas');
    if (!grade) return;

    try {
        const resp = await fetch(`${API_BASE}/conquistas/${usuario.id}`);
        const dados = await resp.json();

        if (!dados.sucesso) throw new Error(dados.mensagem || 'Erro');

        const conquistas = dados.conquistas || [];
        if (conquistas.length === 0) {
            grade.innerHTML = '<p style="color:var(--cinza);padding:12px;">Nenhuma conquista cadastrada.</p>';
            return;
        }

        // Separar desbloqueadas e bloqueadas
        const desbloqueadas = conquistas.filter(c => c.desbloqueada);
        const bloqueadas = conquistas.filter(c => !c.desbloqueada);

        grade.innerHTML = `
            ${desbloqueadas.length > 0 ? `
                <div class="conquistas-grupo">
                    <h4 class="conquistas-grupo-titulo">✅ Desbloqueadas (${desbloqueadas.length})</h4>
                    <div class="conquistas-grade">
                        ${desbloqueadas.map(c => `
                            <div class="card-conquista desbloqueada" title="${c.descricao}">
                                <div class="conquista-icone">${c.icone}</div>
                                <strong>${c.titulo}</strong>
                                <small>${c.data_desbloqueio || ''}</small>
                            </div>
                        `).join('')}
                    </div>
                </div>
            ` : ''}
            ${bloqueadas.length > 0 ? `
                <div class="conquistas-grupo">
                    <h4 class="conquistas-grupo-titulo">🔒 Bloqueadas (${bloqueadas.length})</h4>
                    <div class="conquistas-grade">
                        ${bloqueadas.map(c => `
                            <div class="card-conquista bloqueada" title="${c.descricao}">
                                <div class="conquista-icone conquista-icone-bloqueada">🔒</div>
                                <strong>${c.titulo}</strong>
                                <small>${c.descricao}</small>
                            </div>
                        `).join('')}
                    </div>
                </div>
            ` : ''}
        `;
    } catch (err) {
        console.error('[gamificacao] Erro ao carregar conquistas:', err);
        grade.innerHTML = '<p style="color:var(--cinza);padding:12px;">Não foi possível carregar as conquistas.</p>';
    }
}
