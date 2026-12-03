/**
 * adminController.js — Controlador Central do Painel Administrativo
 * Aprova+ | Gestão de Usuários, Conteúdos, Redações, Suporte, Monitoramento e Configurações
 */

'use strict';

const fs = require('fs');
const bcrypt = require('bcrypt');
const db = require('../services/jsonDatabase');
const { normalizarTipo } = require('../middleware/auth');
const auditService = require('../services/auditService');

// ==========================================
// 1. VISÃO GERAL ADMINISTRATIVA
// ==========================================

/**
 * Classifica o perfil do usuário de forma estrita e mutuamente exclusiva,
 * sem ocultar registros sem classificação.
 */
function classificarPerfilUsuario(tipo) {
    if (!tipo || typeof tipo !== 'string') return 'sem_classificacao';
    const t = tipo.trim().toLowerCase();
    if (t === 'estudante') return 'estudante';
    if (t === 'monitor') return 'monitor';
    if (t === 'professor' || t === 'professor/monitor') return 'professor';
    if (t === 'admin' || t === 'administrador') return 'admin';
    return 'sem_classificacao';
}

async function visaoGeral(req, res) {
    try {
        const [
            usuariosRaw, questoes, redacoes, duvidas, respostas,
            suporte, logsAuditoria, logsErros
        ] = await Promise.all([
            db.getTable('usuarios'),
            db.getTable('questoes'),
            db.getTable('redacoes'),
            db.getTable('duvidas'),
            db.getTable('respostas'),
            db.getTable('suporte'),
            db.getTable('logs_auditoria'),
            db.getTable('logs_erros')
        ]);

        // Garante contagem única por ID de registro
        const usuariosPorId = new Map();
        usuariosRaw.forEach((u, idx) => {
            const chave = u.id !== undefined && u.id !== null ? String(u.id) : `idx_${idx}`;
            if (!usuariosPorId.has(chave)) {
                usuariosPorId.set(chave, u);
            }
        });
        const usuarios = Array.from(usuariosPorId.values());

        // Contagem mutuamente exclusiva por perfil real
        let totalEstudantes = 0;
        let totalMonitores = 0;
        let totalProfessores = 0;
        let totalAdmins = 0;
        let totalSemClassificacao = 0;

        usuarios.forEach(u => {
            const perfil = classificarPerfilUsuario(u.tipo);
            if (perfil === 'estudante') totalEstudantes++;
            else if (perfil === 'monitor') totalMonitores++;
            else if (perfil === 'professor') totalProfessores++;
            else if (perfil === 'admin') totalAdmins++;
            else totalSemClassificacao++;
        });

        const totalAtivos = usuarios.filter(u => u.ativo !== false).length;
        const totalInativos = usuarios.filter(u => u.ativo === false).length;

        // Status de solicitação / revogação (separados da contagem de perfis)
        const getStatusSolicitacao = (u) => String(u.status_solicitacao || '').trim().toLowerCase();
        const totalPendentes = usuarios.filter(u => getStatusSolicitacao(u) === 'pendente').length;
        const totalRevogados = usuarios.filter(u => getStatusSolicitacao(u) === 'revogado').length;
        const totalRejeitados = usuarios.filter(u => getStatusSolicitacao(u) === 'rejeitado').length;

        const monitoresLista = usuarios.filter(u => classificarPerfilUsuario(u.tipo) === 'monitor');
        const monitoresPendentes = monitoresLista.filter(m => getStatusSolicitacao(m) === 'pendente').length;
        const monitoresAprovados = monitoresLista.filter(m => getStatusSolicitacao(m) === 'aprovado').length;
        const monitoresRejeitados = monitoresLista.filter(m => getStatusSolicitacao(m) === 'rejeitado').length;
        const monitoresRevogados = monitoresLista.filter(m => getStatusSolicitacao(m) === 'revogado').length;

        // Novos cadastros nos últimos 30 dias
        const agora = Date.now();
        const trintaDiasAtras = agora - (30 * 24 * 60 * 60 * 1000);
        const novosUltimos30Dias = usuarios.filter(u => {
            if (!u.data_cadastro) return false;
            const t = new Date(u.data_cadastro).getTime();
            return !isNaN(t) && t >= trintaDiasAtras;
        }).length;

        // Histórico de crescimento de usuários por mês (apenas registros reais com data_cadastro válida)
        const cadastrosPorMes = {};
        let registrosComData = 0;
        let registrosSemData = 0;
        usuarios.forEach(u => {
            if (!u.data_cadastro) {
                registrosSemData++;
                return;
            }
            const d = new Date(u.data_cadastro);
            if (isNaN(d.getTime())) {
                registrosSemData++;
                return;
            }
            registrosComData++;
            const chave = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
            cadastrosPorMes[chave] = (cadastrosPorMes[chave] || 0) + 1;
        });

        // Ordena meses cronologicamente (até 6 meses com registros reais, sem inventar meses)
        const mesesOrdenados = Object.keys(cadastrosPorMes).sort();
        const crescimentoHistorico = mesesOrdenados.slice(-6).map(m => ({
            mes: m,
            novos: cadastrosPorMes[m]
        }));

        // Questões
        const totalQuestoes = questoes.length;
        const questoesPublicadas = questoes.filter(q => !q.status || q.status === 'publicada').length;
        const questoesRascunho = questoes.filter(q => q.status === 'rascunho').length;
        const questoesInativas = questoes.filter(q => q.status === 'inativa').length;

        // Redações
        const redacoesPendentes = redacoes.filter(r => r.nota === null || r.nota === undefined).length;
        const redacoesCorrigidas = redacoes.filter(r => r.nota !== null && r.nota !== undefined).length;
        let mediaNotasRedacao = 0;
        if (redacoesCorrigidas > 0) {
            const somaNotas = redacoes
                .filter(r => typeof r.nota === 'number')
                .reduce((acc, curr) => acc + curr.nota, 0);
            mediaNotasRedacao = Math.round(somaNotas / redacoesCorrigidas);
        }

        // Respostas e taxa global de acerto
        const totalRespostas = respostas.length;
        const acertos = respostas.filter(r => r.acertou === true || r.acertou === 1).length;
        const taxaAcertoGlobal = totalRespostas > 0 ? Math.round((acertos / totalRespostas) * 100) : 0;

        // Dúvidas e Suporte
        const duvidasPendentes = duvidas.filter(d => !d.resposta || String(d.resposta).trim().length === 0).length;
        const suportePendente = suporte.filter(s => s.status === 'pendente').length;
        const suporteEmAnalise = suporte.filter(s => s.status === 'em_analise').length;

        // Atividades recentes combinadas
        const atividadesRecentes = [];

        // 1. Novos cadastros recentes (até 5)
        [...usuarios]
            .filter(u => u.data_cadastro)
            .sort((a, b) => new Date(b.data_cadastro) - new Date(a.data_cadastro))
            .slice(0, 5)
            .forEach(u => {
                atividadesRecentes.push({
                    tipo: 'cadastro',
                    icone: 'fa-user-plus',
                    cor: '#2457A7',
                    titulo: `Novo cadastro: ${u.nome}`,
                    descricao: `Perfil: ${normalizarTipo(u.tipo)} | E-mail: ${u.email}`,
                    data: u.data_cadastro
                });
            });

        // 2. Ações recentes de auditoria administrativa (até 5)
        [...logsAuditoria]
            .sort((a, b) => new Date(b.data) - new Date(a.data))
            .slice(0, 5)
            .forEach(l => {
                atividadesRecentes.push({
                    tipo: 'auditoria',
                    icone: 'fa-shield-halved',
                    cor: '#7A234D',
                    titulo: `Ação Admin: ${l.acao}`,
                    descricao: `Por: ${l.admin_nome} | ${l.detalhes ? l.detalhes.substring(0, 60) : ''}`,
                    data: l.data
                });
            });

        // 3. Manifestações de suporte recentes (até 5)
        [...suporte]
            .sort((a, b) => new Date(b.data_criacao) - new Date(a.data_criacao))
            .slice(0, 5)
            .forEach(s => {
                atividadesRecentes.push({
                    tipo: 'suporte',
                    icone: 'fa-headset',
                    cor: '#B45309',
                    titulo: `Suporte [${s.tipo}]: ${s.titulo}`,
                    descricao: `Status: ${s.status}`,
                    data: s.data_criacao
                });
            });

        atividadesRecentes.sort((a, b) => new Date(b.data) - new Date(a.data));
        const atividadesTop10 = atividadesRecentes.slice(0, 10);

        // Alertas do sistema (apenas situações reais)
        const alertas = [];
        let errosUltimas24h = 0;
        if (logsErros.length > 0) {
            errosUltimas24h = logsErros.filter(e => {
                const t = new Date(e.data).getTime();
                return !isNaN(t) && t >= agora - (24 * 60 * 60 * 1000);
            }).length;
        }

        if (redacoesPendentes > 0) {
            alertas.push({
                nivel: redacoesPendentes > 10 ? 'critico' : 'alerta',
                icone: 'fa-pen-nib',
                titulo: 'Redações aguardando correção',
                mensagem: `Há ${redacoesPendentes} redação(ões) pendente(s) de avaliação.`,
                modulo: 'redacoes'
            });
        }
        if (monitoresPendentes > 0) {
            alertas.push({
                nivel: 'alerta',
                icone: 'fa-user-clock',
                titulo: 'Solicitações de monitores pendentes',
                mensagem: `Existem ${monitoresPendentes} solicitação(ões) de monitor aguardando aprovação.`,
                modulo: 'monitores-solicitacoes'
            });
        }
        if (suportePendente > 0) {
            alertas.push({
                nivel: 'alerta',
                icone: 'fa-circle-question',
                titulo: 'Manifestações de suporte pendentes',
                mensagem: `Existem ${suportePendente} solicitação(ões) de suporte sem atendimento.`,
                modulo: 'suporte'
            });
        }
        if (errosUltimas24h > 0) {
            alertas.push({
                nivel: 'critico',
                icone: 'fa-triangle-exclamation',
                titulo: 'Erros registrados nas últimas 24h',
                mensagem: `O sistema capturou ${errosUltimas24h} falha(s) técnica(s) recente(s). Verifique o monitoramento.`,
                modulo: 'monitoramento'
            });
        }
        if (totalInativos > 0) {
            alertas.push({
                nivel: 'info',
                icone: 'fa-user-slash',
                titulo: 'Contas desativadas',
                mensagem: `${totalInativos} conta(s) estão atualmente desativadas no sistema.`,
                modulo: 'usuarios'
            });
        }

        // Distribuição real por perfil (apenas categorias existentes)
        const distribuicao = [
            { perfil: 'Estudantes', total: totalEstudantes, cor: '#2457A7' },
            { perfil: 'Monitores', total: totalMonitores, cor: '#0D9488' }
        ];
        if (totalProfessores > 0) {
            distribuicao.push({ perfil: 'Professores', total: totalProfessores, cor: '#123B70' });
        }
        distribuicao.push({ perfil: 'Administradores', total: totalAdmins, cor: '#7A234D' });
        if (totalSemClassificacao > 0) {
            distribuicao.push({ perfil: 'Sem classificação', total: totalSemClassificacao, cor: '#64748B' });
        }

        res.json({
            sucesso: true,
            indicadores: {
                usuarios: {
                    total: usuarios.length,
                    estudantes: totalEstudantes,
                    monitores: totalMonitores,
                    professores: totalProfessores,
                    admins: totalAdmins,
                    sem_classificacao: totalSemClassificacao,
                    ativos: totalAtivos,
                    inativos: totalInativos,
                    pendentes: totalPendentes,
                    revogados: totalRevogados,
                    rejeitados: totalRejeitados,
                    monitores_detalhes: {
                        total: totalMonitores,
                        pendentes: monitoresPendentes,
                        aprovados: monitoresAprovados,
                        rejeitados: monitoresRejeitados,
                        revogados: monitoresRevogados
                    },
                    novos_30dias: novosUltimos30Dias,
                    registros_com_data: registrosComData,
                    registros_sem_data: registrosSemData,
                    distribuicao,
                    crescimento: crescimentoHistorico
                },
                conteudos: {
                    total_questoes: totalQuestoes,
                    publicadas: questoesPublicadas,
                    rascunho: questoesRascunho,
                    inativas: questoesInativas
                },
                atividades: {
                    total_respostas: totalRespostas,
                    taxa_acerto_global: taxaAcertoGlobal,
                    total_redacoes: redacoes.length,
                    redacoes_pendentes: redacoesPendentes,
                    redacoes_corrigidas: redacoesCorrigidas,
                    media_redacao: mediaNotasRedacao,
                    total_duvidas: duvidas.length,
                    duvidas_pendentes: duvidasPendentes
                },
                suporte: {
                    total: suporte.length,
                    pendente: suportePendente,
                    em_analise: suporteEmAnalise,
                    resolvida: suporte.filter(s => s.status === 'resolvida').length
                },
                monitoramento: {
                    erros_24h: errosUltimas24h,
                    total_erros: logsErros.length
                }
            },
            atividades_recentes: atividadesTop10,
            alertas
        });
    } catch (erro) {
        console.error('[admin] Erro na visão geral:', erro);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao carregar visão geral administrativa.' });
    }
}

// ==========================================
// 2. GERENCIAMENTO DE USUÁRIOS
// ==========================================

async function listarUsuarios(req, res) {
    try {
        const { tipo, ativo, busca, page = 1, limit = 15 } = req.query;

        const usuarios = await db.getTable('usuarios');
        let resultado = [...usuarios];

        if (tipo) {
            resultado = resultado.filter(u => normalizarTipo(u.tipo) === tipo);
        }
        if (ativo !== undefined && ativo !== '') {
            const isAtivo = ativo === 'true';
            resultado = resultado.filter(u => (u.ativo !== false) === isAtivo);
        }
        if (busca) {
            const termo = String(busca).toLowerCase().trim();
            resultado = resultado.filter(u =>
                (u.nome || '').toLowerCase().includes(termo) ||
                (u.email || '').toLowerCase().includes(termo)
            );
        }

        // Ordenar por ID decrescente (mais recentes primeiro)
        resultado.sort((a, b) => Number(b.id) - Number(a.id));

        const total = resultado.length;
        const pageNum = Math.max(1, Number(page));
        const limitNum = Math.min(100, Math.max(1, Number(limit)));
        const offset = (pageNum - 1) * limitNum;
        const paginado = resultado.slice(offset, offset + limitNum);

        // Remove campo senha de toda a resposta
        const semSenha = paginado.map(u => ({
            id: u.id,
            nome: u.nome,
            email: u.email,
            tipo: normalizarTipo(u.tipo),
            objetivo: u.objetivo || null,
            data_cadastro: u.data_cadastro,
            ativo: u.ativo !== false
        }));

        res.json({
            sucesso: true,
            total,
            page: pageNum,
            limit: limitNum,
            total_paginas: Math.ceil(total / limitNum) || 1,
            usuarios: semSenha
        });
    } catch (erro) {
        console.error('[admin] Erro ao listar usuários:', erro);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao listar usuários.' });
    }
}

async function verUsuario(req, res) {
    try {
        const { id } = req.params;
        const idNum = Number(id);

        if (!idNum || isNaN(idNum)) {
            return res.status(400).json({ sucesso: false, mensagem: 'ID inválido.' });
        }

        const usuarios = await db.getTable('usuarios');
        const usuario = usuarios.find(u => Number(u.id) === idNum);
        if (!usuario) {
            return res.status(404).json({ sucesso: false, mensagem: 'Usuário não encontrado.' });
        }

        const { senha, ...semSenha } = usuario;
        semSenha.tipo = normalizarTipo(semSenha.tipo);
        semSenha.ativo = usuario.ativo !== false;

        res.json({ sucesso: true, usuario: semSenha });
    } catch (erro) {
        console.error('[admin] Erro ao ver usuário:', erro);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao buscar usuário.' });
    }
}

async function detalhesUsuario(req, res) {
    try {
        const { id } = req.params;
        const idNum = Number(id);

        if (!idNum || isNaN(idNum)) {
            return res.status(400).json({ sucesso: false, mensagem: 'ID inválido.' });
        }

        const [usuarios, respostas, questoes, assuntos, disciplinas, redacoes, duvidas, metas] = await Promise.all([
            db.getTable('usuarios'),
            db.getTable('respostas'),
            db.getTable('questoes'),
            db.getTable('assuntos'),
            db.getTable('disciplinas'),
            db.getTable('redacoes'),
            db.getTable('duvidas'),
            db.getTable('metas')
        ]);

        const usuario = usuarios.find(u => Number(u.id) === idNum);
        if (!usuario) {
            return res.status(404).json({ sucesso: false, mensagem: 'Usuário não encontrado.' });
        }

        const { senha, ...usuarioBase } = usuario;
        usuarioBase.tipo = normalizarTipo(usuarioBase.tipo);
        usuarioBase.ativo = usuario.ativo !== false;

        let metricas = {};

        if (usuarioBase.tipo === 'estudante') {
            // Respostas do estudante
            const minhasRespostas = respostas.filter(r => Number(r.usuario_id) === idNum);
            const totalRespondidas = minhasRespostas.length;
            const acertos = minhasRespostas.filter(r => r.acertou === true || r.acertou === 1).length;
            const taxaAcerto = totalRespondidas > 0 ? Math.round((acertos / totalRespondidas) * 100) : 0;

            // Desempenho por disciplina
            const discMap = {};
            disciplinas.forEach(d => {
                discMap[d.id] = { nome: d.nome, total: 0, acertos: 0 };
            });

            const assuntoParaDisc = {};
            assuntos.forEach(a => {
                assuntoParaDisc[a.id] = a.disciplina_id;
            });

            const questaoParaDisc = {};
            questoes.forEach(q => {
                questaoParaDisc[q.id] = assuntoParaDisc[q.assunto_id];
            });

            minhasRespostas.forEach(r => {
                const discId = questaoParaDisc[r.questao_id];
                if (discId && discMap[discId]) {
                    discMap[discId].total++;
                    if (r.acertou === true || r.acertou === 1) {
                        discMap[discId].acertos++;
                    }
                }
            });

            const desempenhoDisciplinas = Object.keys(discMap).map(id => {
                const d = discMap[id];
                const pct = d.total > 0 ? Math.round((d.acertos / d.total) * 100) : null;
                return {
                    disciplina_id: Number(id),
                    nome: d.nome,
                    total: d.total,
                    acertos: d.acertos,
                    taxa: pct
                };
            }).filter(d => d.total > 0);

            // Redações do estudante
            const minhasRedacoes = redacoes.filter(r => Number(r.usuario_id) === idNum);
            const redacoesCorrigidas = minhasRedacoes.filter(r => r.nota !== null && r.nota !== undefined);
            const mediaRedacao = redacoesCorrigidas.length > 0
                ? Math.round(redacoesCorrigidas.reduce((a, b) => a + (Number(b.nota) || 0), 0) / redacoesCorrigidas.length)
                : null;

            // Dúvidas
            const minhasDuvidas = duvidas.filter(d => Number(d.usuario_id) === idNum);

            // Metas
            const minhasMetas = metas.filter(m => Number(m.usuario_id) === idNum);

            metricas = {
                questoes: {
                    total: totalRespondidas,
                    acertos,
                    erros: totalRespondidas - acertos,
                    taxa_acerto: taxaAcerto
                },
                disciplinas: desempenhoDisciplinas,
                redacoes: {
                    total: minhasRedacoes.length,
                    corrigidas: redacoesCorrigidas.length,
                    media: mediaRedacao,
                    ultimas: minhasRedacoes.slice(-5).map(r => ({
                        id: r.id,
                        tema: r.tema,
                        nota: r.nota,
                        data_envio: r.data_envio
                    }))
                },
                duvidas: {
                    total: minhasDuvidas.length,
                    respondidas: minhasDuvidas.filter(d => d.resposta).length
                },
                metas: minhasMetas.map(m => ({
                    id: m.id,
                    nome: m.nome_plano,
                    horas: m.horas_semana,
                    status: m.status
                }))
            };
        } else if (usuarioBase.tipo === 'professor') {
            const duvidasRespondidas = duvidas.filter(d => Number(d.professor_id) === idNum && d.resposta).length;
            metricas = {
                duvidas_respondidas: duvidasRespondidas
            };
        }

        res.json({
            sucesso: true,
            usuario: usuarioBase,
            metricas
        });
    } catch (erro) {
        console.error('[admin] Erro ao obter detalhes do usuário:', erro);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao buscar histórico do usuário.' });
    }
}

async function criarUsuario(req, res) {
    try {
        const { nome, email, senha, tipo, objetivo } = req.body;
        const admin = req.usuarioAutenticado;

        if (!nome || !email || !senha) {
            return res.status(400).json({ sucesso: false, mensagem: 'Nome, e-mail e senha são obrigatórios.' });
        }

        const tipoNorm = normalizarTipo(tipo || 'estudante');
        const emailNorm = String(email).trim().toLowerCase();

        const usuarios = await db.getTable('usuarios');
        const existe = usuarios.find(u => u.email && u.email.trim().toLowerCase() === emailNorm);
        if (existe) {
            return res.status(400).json({ sucesso: false, mensagem: 'Este e-mail já está em uso.' });
        }

        const senhaHash = await bcrypt.hash(String(senha), 10);
        const novoUsuario = {
            nome: String(nome).trim(),
            email: emailNorm,
            senha: senhaHash,
            tipo: tipoNorm,
            objetivo: objetivo ? String(objetivo).trim() : 'ENEM',
            ativo: true,
            data_cadastro: new Date().toISOString(),
            criado_por_admin: admin.id
        };

        const resultado = await db.insert('usuarios', novoUsuario);

        await auditService.registrarAuditoria({
            adminId: admin.id,
            adminNome: admin.nome,
            acao: 'CRIAR_USUARIO',
            detalhes: { usuario_id: resultado.insertId, email: emailNorm, tipo: tipoNorm },
            ip: req.ip
        });

        res.status(201).json({
            sucesso: true,
            mensagem: `Usuário ${novoUsuario.nome} cadastrado com perfil ${tipoNorm}.`,
            usuario: {
                id: resultado.insertId,
                nome: novoUsuario.nome,
                email: novoUsuario.email,
                tipo: tipoNorm,
                ativo: true,
                data_cadastro: novoUsuario.data_cadastro
            }
        });
    } catch (erro) {
        console.error('[admin] Erro ao criar usuário:', erro);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao criar usuário.' });
    }
}

async function alterarPerfil(req, res) {
    try {
        const { id } = req.params;
        const { tipo } = req.body;
        const admin = req.usuarioAutenticado;

        const idNum = Number(id);
        if (!idNum || isNaN(idNum)) {
            return res.status(400).json({ sucesso: false, mensagem: 'ID inválido.' });
        }

        const tiposValidos = ['estudante', 'professor', 'admin'];
        const tipoNormalizado = normalizarTipo(tipo);
        if (!tiposValidos.includes(tipoNormalizado)) {
            return res.status(400).json({
                sucesso: false,
                mensagem: 'Tipo inválido. Use: estudante, professor ou admin.'
            });
        }

        const usuarios = await db.getTable('usuarios');
        const usuario = usuarios.find(u => Number(u.id) === idNum);
        if (!usuario) {
            return res.status(404).json({ sucesso: false, mensagem: 'Usuário não encontrado.' });
        }

        const tipoAtual = normalizarTipo(usuario.tipo);

        // Proteger contra auto-rebaixamento do próprio admin logado
        if (idNum === admin.id && tipoNormalizado !== 'admin') {
            return res.status(400).json({
                sucesso: false,
                mensagem: 'Você não pode revogar seu próprio privilégio de administrador.'
            });
        }

        // Proteger contra remoção do último admin
        if (tipoAtual === 'admin' && tipoNormalizado !== 'admin') {
            const totalAdmins = usuarios.filter(u => normalizarTipo(u.tipo) === 'admin' && u.ativo !== false).length;
            if (totalAdmins <= 1) {
                return res.status(400).json({
                    sucesso: false,
                    mensagem: 'Não é possível remover o único administrador ativo do sistema.'
                });
            }
        }

        await db.updateWhere(
            'usuarios',
            u => Number(u.id) === idNum,
            u => ({
                ...u,
                tipo: tipoNormalizado,
                auditoria_ultima_alteracao: {
                    campo: 'tipo',
                    valor_anterior: tipoAtual,
                    valor_novo: tipoNormalizado,
                    alterado_por: admin.id,
                    data: new Date().toISOString()
                }
            })
        );

        await auditService.registrarAuditoria({
            adminId: admin.id,
            adminNome: admin.nome,
            acao: 'ALTERAR_PERFIL',
            detalhes: { usuario_id: idNum, anterior: tipoAtual, novo: tipoNormalizado },
            ip: req.ip
        });

        res.json({
            sucesso: true,
            mensagem: `Perfil de ${usuario.nome} alterado para ${tipoNormalizado} com sucesso.`,
            usuario_id: idNum,
            tipo_anterior: tipoAtual,
            tipo_novo: tipoNormalizado
        });
    } catch (erro) {
        console.error('[admin] Erro ao alterar perfil:', erro);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao alterar perfil.' });
    }
}

async function alterarStatusConta(req, res) {
    try {
        const { id } = req.params;
        const { ativo } = req.body;
        const admin = req.usuarioAutenticado;

        const idNum = Number(id);
        if (!idNum || isNaN(idNum)) {
            return res.status(400).json({ sucesso: false, mensagem: 'ID inválido.' });
        }

        if (typeof ativo !== 'boolean') {
            return res.status(400).json({ sucesso: false, mensagem: 'Campo "ativo" deve ser true ou false.' });
        }

        // Admin não pode desativar a própria conta
        if (idNum === admin.id && !ativo) {
            return res.status(400).json({
                sucesso: false,
                mensagem: 'Você não pode desativar sua própria conta.'
            });
        }

        const usuarios = await db.getTable('usuarios');
        const usuario = usuarios.find(u => Number(u.id) === idNum);
        if (!usuario) {
            return res.status(404).json({ sucesso: false, mensagem: 'Usuário não encontrado.' });
        }

        // Proteger o último admin ativo
        if (!ativo && normalizarTipo(usuario.tipo) === 'admin') {
            const totalAdminsAtivos = usuarios.filter(u =>
                normalizarTipo(u.tipo) === 'admin' && u.ativo !== false
            ).length;
            if (totalAdminsAtivos <= 1) {
                return res.status(400).json({
                    sucesso: false,
                    mensagem: 'Não é possível desativar o único administrador ativo.'
                });
            }
        }

        await db.updateWhere(
            'usuarios',
            u => Number(u.id) === idNum,
            u => {
                const atualizacoes = { ...u, ativo, data_alteracao_status: new Date().toISOString() };
                if (ativo && normalizarTipo(u.tipo) === 'monitor' && u.status_solicitacao === 'pendente') {
                    atualizacoes.status_solicitacao = 'aprovado';
                    atualizacoes.data_aprovacao = new Date().toISOString();
                    atualizacoes.aprovado_por_id = admin.id;
                    atualizacoes.aprovado_por_nome = admin.nome;
                    atualizacoes.motivo_rejeicao = null;
                }
                return atualizacoes;
            }
        );

        await auditService.registrarAuditoria({
            adminId: admin.id,
            adminNome: admin.nome,
            acao: ativo ? 'ATIVAR_CONTA' : 'DESATIVAR_CONTA',
            detalhes: { usuario_id: idNum, usuario_nome: usuario.nome },
            ip: req.ip
        });

        res.json({
            sucesso: true,
            mensagem: `Conta ${ativo ? 'ativada' : 'desativada'} com sucesso.`,
            usuario_id: idNum,
            ativo
        });
    } catch (erro) {
        console.error('[admin] Erro ao alterar status da conta:', erro);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao alterar status da conta.' });
    }
}

// ==========================================
// 3. GERENCIAMENTO DE CONTEÚDOS (DISCIPLINAS E ASSUNTOS)
// ==========================================

async function listarDisciplinas(req, res) {
    try {
        const [disciplinas, assuntos, questoes] = await Promise.all([
            db.getTable('disciplinas'),
            db.getTable('assuntos'),
            db.getTable('questoes')
        ]);

        const discComTotais = disciplinas.map(d => {
            const meusAssuntos = assuntos.filter(a => Number(a.disciplina_id) === Number(d.id));
            const assuntoIds = meusAssuntos.map(a => Number(a.id));
            const minhasQuestoes = questoes.filter(q => assuntoIds.includes(Number(q.assunto_id)));
            return {
                id: d.id,
                nome: d.nome,
                total_assuntos: meusAssuntos.length,
                total_questoes: minhasQuestoes.length
            };
        });

        res.json({ sucesso: true, disciplinas: discComTotais });
    } catch (erro) {
        console.error('[admin] Erro ao listar disciplinas:', erro);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao listar disciplinas.' });
    }
}

async function criarDisciplina(req, res) {
    try {
        const { nome } = req.body;
        const admin = req.usuarioAutenticado;

        if (!nome || !String(nome).trim()) {
            return res.status(400).json({ sucesso: false, mensagem: 'O nome da disciplina é obrigatório.' });
        }

        const nomeTrim = String(nome).trim();
        const disciplinas = await db.getTable('disciplinas');
        const jaExiste = disciplinas.find(d => d.nome.toLowerCase() === nomeTrim.toLowerCase());
        if (jaExiste) {
            return res.status(400).json({ sucesso: false, mensagem: 'Já existe uma disciplina com este nome.' });
        }

        const resultado = await db.insert('disciplinas', { nome: nomeTrim });

        await auditService.registrarAuditoria({
            adminId: admin.id,
            adminNome: admin.nome,
            acao: 'CRIAR_DISCIPLINA',
            detalhes: { id: resultado.insertId, nome: nomeTrim },
            ip: req.ip
        });

        res.status(201).json({
            sucesso: true,
            mensagem: 'Disciplina criada com sucesso!',
            disciplina: { id: resultado.insertId, nome: nomeTrim }
        });
    } catch (erro) {
        console.error('[admin] Erro ao criar disciplina:', erro);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao criar disciplina.' });
    }
}

async function editarDisciplina(req, res) {
    try {
        const { id } = req.params;
        const { nome } = req.body;
        const admin = req.usuarioAutenticado;
        const idNum = Number(id);

        if (!idNum) return res.status(400).json({ sucesso: false, mensagem: 'ID inválido.' });
        if (!nome || !String(nome).trim()) {
            return res.status(400).json({ sucesso: false, mensagem: 'O nome da disciplina é obrigatório.' });
        }

        const disciplinas = await db.getTable('disciplinas');
        const disc = disciplinas.find(d => Number(d.id) === idNum);
        if (!disc) {
            return res.status(404).json({ sucesso: false, mensagem: 'Disciplina não encontrada.' });
        }

        const nomeTrim = String(nome).trim();
        await db.updateWhere('disciplinas', d => Number(d.id) === idNum, d => ({ ...d, nome: nomeTrim }));

        await auditService.registrarAuditoria({
            adminId: admin.id,
            adminNome: admin.nome,
            acao: 'EDITAR_DISCIPLINA',
            detalhes: { id: idNum, anterior: disc.nome, novo: nomeTrim },
            ip: req.ip
        });

        res.json({ sucesso: true, mensagem: 'Disciplina atualizada com sucesso!' });
    } catch (erro) {
        console.error('[admin] Erro ao editar disciplina:', erro);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao editar disciplina.' });
    }
}

async function excluirDisciplina(req, res) {
    try {
        const { id } = req.params;
        const admin = req.usuarioAutenticado;
        const idNum = Number(id);

        const [disciplinas, assuntos] = await Promise.all([
            db.getTable('disciplinas'),
            db.getTable('assuntos')
        ]);

        const disc = disciplinas.find(d => Number(d.id) === idNum);
        if (!disc) {
            return res.status(404).json({ sucesso: false, mensagem: 'Disciplina não encontrada.' });
        }

        // Verificação segura de dependências
        const assuntosVinculados = assuntos.filter(a => Number(a.disciplina_id) === idNum);
        if (assuntosVinculados.length > 0) {
            return res.status(400).json({
                sucesso: false,
                mensagem: `Não é possível excluir: existem ${assuntosVinculados.length} assunto(s) vinculados a esta disciplina.`
            });
        }

        await db.deleteWhere('disciplinas', d => Number(d.id) === idNum);

        await auditService.registrarAuditoria({
            adminId: admin.id,
            adminNome: admin.nome,
            acao: 'EXCLUIR_DISCIPLINA',
            detalhes: { id: idNum, nome: disc.nome },
            ip: req.ip
        });

        res.json({ sucesso: true, mensagem: `Disciplina "${disc.nome}" excluída com sucesso.` });
    } catch (erro) {
        console.error('[admin] Erro ao excluir disciplina:', erro);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao excluir disciplina.' });
    }
}

async function listarAssuntos(req, res) {
    try {
        const { disciplina_id } = req.query;
        const [assuntos, disciplinas, questoes] = await Promise.all([
            db.getTable('assuntos'),
            db.getTable('disciplinas'),
            db.getTable('questoes')
        ]);

        const discMap = {};
        disciplinas.forEach(d => { discMap[d.id] = d.nome; });

        let resultado = assuntos;
        if (disciplina_id) {
            resultado = resultado.filter(a => Number(a.disciplina_id) === Number(disciplina_id));
        }

        const enriquecidos = resultado.map(a => {
            const qtdQuestoes = questoes.filter(q => Number(q.assunto_id) === Number(a.id)).length;
            return {
                id: a.id,
                disciplina_id: a.disciplina_id,
                disciplina_nome: discMap[a.disciplina_id] || 'Não identificada',
                nome: a.nome,
                total_questoes: qtdQuestoes
            };
        });

        res.json({ sucesso: true, assuntos: enriquecidos });
    } catch (erro) {
        console.error('[admin] Erro ao listar assuntos:', erro);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao listar assuntos.' });
    }
}

async function criarAssunto(req, res) {
    try {
        const { disciplina_id, nome } = req.body;
        const admin = req.usuarioAutenticado;

        if (!disciplina_id || !nome || !String(nome).trim()) {
            return res.status(400).json({ sucesso: false, mensagem: 'Disciplina e nome do assunto são obrigatórios.' });
        }

        const disciplinas = await db.getTable('disciplinas');
        const existeDisc = disciplinas.find(d => Number(d.id) === Number(disciplina_id));
        if (!existeDisc) {
            return res.status(400).json({ sucesso: false, mensagem: 'Disciplina selecionada não existe.' });
        }

        const nomeTrim = String(nome).trim();
        const resultado = await db.insert('assuntos', {
            disciplina_id: Number(disciplina_id),
            nome: nomeTrim
        });

        await auditService.registrarAuditoria({
            adminId: admin.id,
            adminNome: admin.nome,
            acao: 'CRIAR_ASSUNTO',
            detalhes: { id: resultado.insertId, disciplina: existeDisc.nome, nome: nomeTrim },
            ip: req.ip
        });

        res.status(201).json({
            sucesso: true,
            mensagem: 'Assunto criado com sucesso!',
            assunto: { id: resultado.insertId, disciplina_id: Number(disciplina_id), nome: nomeTrim }
        });
    } catch (erro) {
        console.error('[admin] Erro ao criar assunto:', erro);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao criar assunto.' });
    }
}

async function editarAssunto(req, res) {
    try {
        const { id } = req.params;
        const { disciplina_id, nome } = req.body;
        const admin = req.usuarioAutenticado;
        const idNum = Number(id);

        if (!idNum) return res.status(400).json({ sucesso: false, mensagem: 'ID inválido.' });
        if (!nome || !String(nome).trim()) {
            return res.status(400).json({ sucesso: false, mensagem: 'O nome do assunto é obrigatório.' });
        }

        const assuntos = await db.getTable('assuntos');
        const assunto = assuntos.find(a => Number(a.id) === idNum);
        if (!assunto) {
            return res.status(404).json({ sucesso: false, mensagem: 'Assunto não encontrado.' });
        }

        const nomeTrim = String(nome).trim();
        const discId = disciplina_id ? Number(disciplina_id) : assunto.disciplina_id;

        await db.updateWhere('assuntos', a => Number(a.id) === idNum, a => ({
            ...a,
            disciplina_id: discId,
            nome: nomeTrim
        }));

        await auditService.registrarAuditoria({
            adminId: admin.id,
            adminNome: admin.nome,
            acao: 'EDITAR_ASSUNTO',
            detalhes: { id: idNum, anterior: assunto.nome, novo: nomeTrim },
            ip: req.ip
        });

        res.json({ sucesso: true, mensagem: 'Assunto atualizado com sucesso!' });
    } catch (erro) {
        console.error('[admin] Erro ao editar assunto:', erro);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao editar assunto.' });
    }
}

async function excluirAssunto(req, res) {
    try {
        const { id } = req.params;
        const admin = req.usuarioAutenticado;
        const idNum = Number(id);

        const [assuntos, questoes] = await Promise.all([
            db.getTable('assuntos'),
            db.getTable('questoes')
        ]);

        const assunto = assuntos.find(a => Number(a.id) === idNum);
        if (!assunto) {
            return res.status(404).json({ sucesso: false, mensagem: 'Assunto não encontrado.' });
        }

        // Verificação segura de questões vinculadas
        const questoesVinculadas = questoes.filter(q => Number(q.assunto_id) === idNum);
        if (questoesVinculadas.length > 0) {
            return res.status(400).json({
                sucesso: false,
                mensagem: `Não é possível excluir: existem ${questoesVinculadas.length} questão(ões) vinculadas a este assunto.`
            });
        }

        await db.deleteWhere('assuntos', a => Number(a.id) === idNum);

        await auditService.registrarAuditoria({
            adminId: admin.id,
            adminNome: admin.nome,
            acao: 'EXCLUIR_ASSUNTO',
            detalhes: { id: idNum, nome: assunto.nome },
            ip: req.ip
        });

        res.json({ sucesso: true, mensagem: `Assunto "${assunto.nome}" excluído com sucesso.` });
    } catch (erro) {
        console.error('[admin] Erro ao excluir assunto:', erro);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao excluir assunto.' });
    }
}

async function obterQuestao(req, res) {
    try {
        const { id } = req.params;
        const idNum = Number(id);

        const [questoes, assuntos, disciplinas] = await Promise.all([
            db.getTable('questoes'),
            db.getTable('assuntos'),
            db.getTable('disciplinas')
        ]);

        const questao = questoes.find(q => Number(q.id) === idNum);
        if (!questao) {
            return res.status(404).json({ sucesso: false, mensagem: 'Questão não encontrada.' });
        }

        const assunto = assuntos.find(a => Number(a.id) === Number(questao.assunto_id));
        const disciplina = assunto ? disciplinas.find(d => Number(d.id) === Number(assunto.disciplina_id)) : null;

        res.json({
            sucesso: true,
            questao: {
                ...questao,
                assunto_nome: assunto ? assunto.nome : null,
                disciplina_id: disciplina ? disciplina.id : null,
                disciplina_nome: disciplina ? disciplina.nome : null
            }
        });
    } catch (erro) {
        console.error('[admin] Erro ao obter questão:', erro);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao buscar questão.' });
    }
}

// ==========================================
// 4. GERENCIAMENTO DE REDAÇÕES
// ==========================================

async function listarRedacoes(req, res) {
    try {
        const { status, busca, page = 1, limit = 15 } = req.query;

        const [redacoes, usuarios] = await Promise.all([
            db.getTable('redacoes'),
            db.getTable('usuarios')
        ]);

        const userMap = {};
        usuarios.forEach(u => {
            userMap[u.id] = { nome: u.nome, email: u.email };
        });

        let resultado = redacoes.map(r => ({
            id: r.id,
            usuario_id: r.usuario_id,
            estudante_nome: userMap[r.usuario_id] ? userMap[r.usuario_id].nome : 'Estudante Desconhecido',
            estudante_email: userMap[r.usuario_id] ? userMap[r.usuario_id].email : '',
            tema: r.tema,
            nota: r.nota,
            status: (r.nota !== null && r.nota !== undefined) ? 'corrigida' : 'pendente',
            data_envio: r.data_envio,
            data_correcao: r.data_correcao || null
        }));

        if (status) {
            resultado = resultado.filter(r => r.status === status);
        }

        if (busca) {
            const termo = String(busca).toLowerCase().trim();
            resultado = resultado.filter(r =>
                (r.tema || '').toLowerCase().includes(termo) ||
                (r.estudante_nome || '').toLowerCase().includes(termo) ||
                (r.estudante_email || '').toLowerCase().includes(termo)
            );
        }

        resultado.sort((a, b) => new Date(b.data_envio) - new Date(a.data_envio));

        const total = resultado.length;
        const pageNum = Math.max(1, Number(page));
        const limitNum = Math.min(100, Math.max(1, Number(limit)));
        const offset = (pageNum - 1) * limitNum;
        const paginado = resultado.slice(offset, offset + limitNum);

        res.json({
            sucesso: true,
            total,
            page: pageNum,
            limit: limitNum,
            total_paginas: Math.ceil(total / limitNum) || 1,
            redacoes: paginado
        });
    } catch (erro) {
        console.error('[admin] Erro ao listar redações:', erro);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao listar redações.' });
    }
}

async function verRedacao(req, res) {
    try {
        const { id } = req.params;
        const idNum = Number(id);

        const [redacoes, usuarios] = await Promise.all([
            db.getTable('redacoes'),
            db.getTable('usuarios')
        ]);

        const redacao = redacoes.find(r => Number(r.id) === idNum);
        if (!redacao) {
            return res.status(404).json({ sucesso: false, mensagem: 'Redação não encontrada.' });
        }

        const estudante = usuarios.find(u => Number(u.id) === Number(redacao.usuario_id));

        res.json({
            sucesso: true,
            redacao: {
                ...redacao,
                estudante_nome: estudante ? estudante.nome : 'Estudante Desconhecido',
                estudante_email: estudante ? estudante.email : ''
            }
        });
    } catch (erro) {
        console.error('[admin] Erro ao ver redação:', erro);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao buscar detalhes da redação.' });
    }
}

// ==========================================
// 5. RECLAMAÇÕES, SUGESTÕES E SUPORTE
// ==========================================

async function listarSuporte(req, res) {
    try {
        const { status, tipo, busca, page = 1, limit = 15 } = req.query;

        const [suporte, usuarios] = await Promise.all([
            db.getTable('suporte'),
            db.getTable('usuarios')
        ]);

        const userMap = {};
        usuarios.forEach(u => {
            userMap[u.id] = { nome: u.nome, email: u.email, tipo: normalizarTipo(u.tipo) };
        });

        let resultado = suporte.map(s => ({
            id: s.id,
            usuario_id: s.usuario_id,
            usuario_nome: userMap[s.usuario_id] ? userMap[s.usuario_id].nome : 'Usuário',
            usuario_email: userMap[s.usuario_id] ? userMap[s.usuario_id].email : '',
            usuario_tipo: userMap[s.usuario_id] ? userMap[s.usuario_id].tipo : 'estudante',
            tipo: s.tipo || 'reclamacao',
            titulo: s.titulo,
            mensagem: s.mensagem,
            status: s.status || 'pendente',
            resposta_admin: s.resposta_admin || null,
            data_criacao: s.data_criacao,
            data_resposta: s.data_resposta || null
        }));

        if (status) {
            resultado = resultado.filter(s => s.status === status);
        }
        if (tipo) {
            resultado = resultado.filter(s => s.tipo === tipo);
        }
        if (busca) {
            const termo = String(busca).toLowerCase().trim();
            resultado = resultado.filter(s =>
                (s.titulo || '').toLowerCase().includes(termo) ||
                (s.mensagem || '').toLowerCase().includes(termo) ||
                (s.usuario_nome || '').toLowerCase().includes(termo)
            );
        }

        resultado.sort((a, b) => new Date(b.data_criacao) - new Date(a.data_criacao));

        const total = resultado.length;
        const pageNum = Math.max(1, Number(page));
        const limitNum = Math.min(100, Math.max(1, Number(limit)));
        const offset = (pageNum - 1) * limitNum;
        const paginado = resultado.slice(offset, offset + limitNum);

        res.json({
            sucesso: true,
            total,
            page: pageNum,
            limit: limitNum,
            total_paginas: Math.ceil(total / limitNum) || 1,
            chamados: paginado
        });
    } catch (erro) {
        console.error('[admin] Erro ao listar suporte:', erro);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao listar chamados de suporte.' });
    }
}

async function verSuporte(req, res) {
    try {
        const { id } = req.params;
        const idNum = Number(id);

        const [suporte, usuarios] = await Promise.all([
            db.getTable('suporte'),
            db.getTable('usuarios')
        ]);

        const chamado = suporte.find(s => Number(s.id) === idNum);
        if (!chamado) {
            return res.status(404).json({ sucesso: false, mensagem: 'Chamado de suporte não encontrado.' });
        }

        const usuario = usuarios.find(u => Number(u.id) === Number(chamado.usuario_id));

        res.json({
            sucesso: true,
            chamado: {
                ...chamado,
                usuario_nome: usuario ? usuario.nome : 'Usuário',
                usuario_email: usuario ? usuario.email : '',
                usuario_tipo: usuario ? normalizarTipo(usuario.tipo) : 'estudante'
            }
        });
    } catch (erro) {
        console.error('[admin] Erro ao ver chamado de suporte:', erro);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao buscar detalhes do chamado.' });
    }
}

async function atualizarSuporte(req, res) {
    try {
        const { id } = req.params;
        const { status, resposta_admin } = req.body;
        const admin = req.usuarioAutenticado;
        const idNum = Number(id);

        const statusValidos = ['pendente', 'em_analise', 'resolvida'];
        if (status && !statusValidos.includes(status)) {
            return res.status(400).json({ sucesso: false, mensagem: 'Status inválido. Use: pendente, em_analise ou resolvida.' });
        }

        const suporte = await db.getTable('suporte');
        const chamado = suporte.find(s => Number(s.id) === idNum);
        if (!chamado) {
            return res.status(404).json({ sucesso: false, mensagem: 'Chamado não encontrado.' });
        }

        await db.updateWhere('suporte', s => Number(s.id) === idNum, s => ({
            ...s,
            status: status || s.status,
            resposta_admin: resposta_admin !== undefined ? String(resposta_admin).trim() : s.resposta_admin,
            respondido_por: admin.id,
            data_resposta: new Date().toISOString()
        }));

        await auditService.registrarAuditoria({
            adminId: admin.id,
            adminNome: admin.nome,
            acao: 'ATUALIZAR_SUPORTE',
            detalhes: { chamado_id: idNum, novo_status: status },
            ip: req.ip
        });

        res.json({
            sucesso: true,
            mensagem: 'Chamado de suporte atualizado com sucesso!'
        });
    } catch (erro) {
        console.error('[admin] Erro ao atualizar suporte:', erro);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao atualizar chamado.' });
    }
}

// ==========================================
// 6. MONITORAMENTO E SAÚDE DO SISTEMA
// ==========================================

async function saudeSistema(req, res) {
    try {
        const raw = await db.readData();
        const tables = raw.tables || {};

        // Estatísticas do Banco JSON
        const tabelasStats = {};
        let totalRegistros = 0;
        for (const t of Object.keys(tables)) {
            const count = Array.isArray(tables[t].data) ? tables[t].data.length : 0;
            tabelasStats[t] = count;
            totalRegistros += count;
        }

        let tamanhoArquivoBytes = 0;
        try {
            const stat = fs.statSync(db.DB_PATH);
            tamanhoArquivoBytes = stat.size;
        } catch (_) { }

        // Uso de memória
        const mem = process.memoryUsage();
        const memoriaMB = {
            rss: Math.round(mem.rss / (1024 * 1024)),
            heapTotal: Math.round(mem.heapTotal / (1024 * 1024)),
            heapUsed: Math.round(mem.heapUsed / (1024 * 1024))
        };

        // Formatação do Uptime
        const uptimeSegundos = Math.floor(process.uptime());
        const dias = Math.floor(uptimeSegundos / (3600 * 24));
        const horas = Math.floor((uptimeSegundos % (3600 * 24)) / 3600);
        const minutos = Math.floor((uptimeSegundos % 3600) / 60);
        const segundos = uptimeSegundos % 60;
        const uptimeFormatado = `${dias}d ${horas}h ${minutos}m ${segundos}s`;

        res.json({
            sucesso: true,
            saude: {
                servidor: {
                    status: 'operacional',
                    node_version: process.version,
                    plataforma: process.platform,
                    uptime_segundos: uptimeSegundos,
                    uptime: uptimeFormatado,
                    memoria: memoriaMB
                },
                banco_dados: {
                    tipo: 'JSON Database (Atômico)',
                    caminho: 'data/dados.json',
                    tamanho_kb: Math.round(tamanhoArquivoBytes / 1024),
                    total_tabelas: Object.keys(tables).length,
                    total_registros: totalRegistros,
                    tabelas: tabelasStats
                },
                modulos: {
                    autenticacao: 'operacional',
                    banco_questoes: 'operacional',
                    correcao_redacoes: 'operacional',
                    central_suporte: 'operacional'
                }
            }
        });
    } catch (erro) {
        console.error('[admin] Erro ao obter saúde do sistema:', erro);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao verificar saúde do sistema.' });
    }
}

async function listarLogsAuditoria(req, res) {
    try {
        const { busca, acao, page = 1, limit = 20 } = req.query;

        const logs = await db.getTable('logs_auditoria');
        let resultado = [...logs];

        if (acao) {
            resultado = resultado.filter(l => l.acao === acao);
        }
        if (busca) {
            const termo = String(busca).toLowerCase().trim();
            resultado = resultado.filter(l =>
                (l.acao || '').toLowerCase().includes(termo) ||
                (l.admin_nome || '').toLowerCase().includes(termo) ||
                (l.detalhes || '').toLowerCase().includes(termo)
            );
        }

        resultado.sort((a, b) => new Date(b.data) - new Date(a.data));

        const total = resultado.length;
        const pageNum = Math.max(1, Number(page));
        const limitNum = Math.min(100, Math.max(1, Number(limit)));
        const offset = (pageNum - 1) * limitNum;
        const paginado = resultado.slice(offset, offset + limitNum);

        res.json({
            sucesso: true,
            total,
            page: pageNum,
            limit: limitNum,
            total_paginas: Math.ceil(total / limitNum) || 1,
            logs: paginado
        });
    } catch (erro) {
        console.error('[admin] Erro ao listar logs de auditoria:', erro);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao listar auditoria.' });
    }
}

async function listarLogsErros(req, res) {
    try {
        const { page = 1, limit = 20 } = req.query;

        const erros = await db.getTable('logs_erros');
        const ordenados = [...erros].sort((a, b) => new Date(b.data) - new Date(a.data));

        const total = ordenados.length;
        const pageNum = Math.max(1, Number(page));
        const limitNum = Math.min(100, Math.max(1, Number(limit)));
        const offset = (pageNum - 1) * limitNum;
        const paginado = ordenados.slice(offset, offset + limitNum);

        res.json({
            sucesso: true,
            total,
            page: pageNum,
            limit: limitNum,
            total_paginas: Math.ceil(total / limitNum) || 1,
            erros: paginado
        });
    } catch (erro) {
        console.error('[admin] Erro ao listar logs de erros:', erro);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao listar falhas do sistema.' });
    }
}

async function limparLogsErros(req, res) {
    try {
        const admin = req.usuarioAutenticado;
        await db.deleteWhere('logs_erros', () => true);

        await auditService.registrarAuditoria({
            adminId: admin.id,
            adminNome: admin.nome,
            acao: 'LIMPAR_LOGS_ERROS',
            detalhes: 'Todos os registros de falhas técnicas foram limpos.',
            ip: req.ip
        });

        res.json({ sucesso: true, mensagem: 'Histórico de erros limpo com sucesso.' });
    } catch (erro) {
        console.error('[admin] Erro ao limpar logs de erros:', erro);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao limpar histórico de erros.' });
    }
}

// ==========================================
// 7. CONFIGURAÇÕES ADMINISTRATIVAS
// ==========================================

async function obterConfiguracoes(req, res) {
    try {
        const configs = await db.getTable('configuracoes');
        const padrao = {
            id: 1,
            permitir_cadastro_publico: true,
            modo_manutencao: false,
            limite_redacoes_semana: 5,
            prazo_resposta_duvidas_dias: 3,
            notificacoes_sistema: true,
            ultima_atualizacao: new Date().toISOString()
        };

        const config = configs.length > 0 ? configs[0] : padrao;
        res.json({ sucesso: true, configuracoes: config });
    } catch (erro) {
        console.error('[admin] Erro ao obter configurações:', erro);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao carregar configurações.' });
    }
}

async function atualizarConfiguracoes(req, res) {
    try {
        const admin = req.usuarioAutenticado;
        const {
            permitir_cadastro_publico,
            modo_manutencao,
            limite_redacoes_semana,
            prazo_resposta_duvidas_dias,
            notificacoes_sistema
        } = req.body;

        const configs = await db.getTable('configuracoes');

        const novasConfig = {
            id: 1,
            permitir_cadastro_publico: typeof permitir_cadastro_publico === 'boolean' ? permitir_cadastro_publico : true,
            modo_manutencao: typeof modo_manutencao === 'boolean' ? modo_manutencao : false,
            limite_redacoes_semana: Number(limite_redacoes_semana) > 0 ? Number(limite_redacoes_semana) : 5,
            prazo_resposta_duvidas_dias: Number(prazo_resposta_duvidas_dias) > 0 ? Number(prazo_resposta_duvidas_dias) : 3,
            notificacoes_sistema: typeof notificacoes_sistema === 'boolean' ? notificacoes_sistema : true,
            ultima_atualizacao: new Date().toISOString(),
            atualizado_por: admin.nome
        };

        if (configs.length === 0) {
            await db.insert('configuracoes', novasConfig);
        } else {
            await db.updateWhere('configuracoes', c => c.id === 1 || c.id === configs[0].id, () => novasConfig);
        }

        await auditService.registrarAuditoria({
            adminId: admin.id,
            adminNome: admin.nome,
            acao: 'ATUALIZAR_CONFIGURACOES',
            detalhes: novasConfig,
            ip: req.ip
        });

        res.json({
            sucesso: true,
            mensagem: 'Configurações administrativas salvas com sucesso!',
            configuracoes: novasConfig
        });
    } catch (erro) {
        console.error('[admin] Erro ao atualizar configurações:', erro);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao salvar configurações.' });
    }
}

// ==========================================
// 8. GERENCIAMENTO DE MONITORES
// ==========================================

async function estatisticasMonitores(req, res) {
    try {
        const [usuarios, vinculos, duvidas] = await Promise.all([
            db.getTable('usuarios'),
            db.getTable('monitoria_estudantes'),
            db.getTable('duvidas')
        ]);

        const monitores = usuarios.filter(u => normalizarTipo(u.tipo) === 'monitor');
        const ativos = monitores.filter(m => m.ativo !== false && m.status_solicitacao !== 'revogado' && m.status_solicitacao !== 'pendente').length;
        const inativos = monitores.filter(m => m.ativo === false).length;
        const pendentes = monitores.filter(m => m.status_solicitacao === 'pendente').length;
        const revogados = monitores.filter(m => m.status_solicitacao === 'revogado').length;
        const inativosOuRevogados = monitores.filter(m => m.ativo === false || m.status_solicitacao === 'revogado' || m.status_solicitacao === 'suspenso').length;

        // Total de estudantes acompanhados únicos com vínculo ativo
        const vinculosAtivos = vinculos.filter(v => v.status !== 'inativo');
        const estudantesUnicos = new Set(vinculosAtivos.map(v => Number(v.estudante_id)));

        // Dúvidas atendidas por monitores
        const idsMonitores = new Set(monitores.map(m => Number(m.id)));
        const duvidasRespondidas = duvidas.filter(d =>
            d.resposta && (idsMonitores.has(Number(d.monitor_id)) || idsMonitores.has(Number(d.professor_id)))
        ).length;

        const atendimentosPendentes = duvidas.filter(d =>
            !d.resposta || String(d.resposta).trim().length === 0
        ).length;

        const payloadStats = {
            total_monitores: monitores.length,
            monitores_ativos: ativos,
            monitores_inativos: inativos,
            solicitacoes_pendentes: pendentes,
            monitores_revogados: revogados,
            inativos_ou_revogados: inativosOuRevogados,
            ativos,
            inativos,
            pendentes,
            total_estudantes_acompanhados: estudantesUnicos.size,
            total_duvidas_respondidas: duvidasRespondidas,
            duvidas_respondidas: duvidasRespondidas,
            atendimentos_pendentes: atendimentosPendentes
        };

        res.json({
            sucesso: true,
            dados: payloadStats,
            stats: payloadStats
        });
    } catch (erro) {
        console.error('[admin] Erro ao obter estatísticas de monitores:', erro);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao obter estatísticas de monitores.' });
    }
}

async function listarMonitores(req, res) {
    try {
        const { busca, status, disciplina_id, page = 1, limit = 15 } = req.query;

        const [usuarios, disciplinas, vinculos, duvidas] = await Promise.all([
            db.getTable('usuarios'),
            db.getTable('disciplinas'),
            db.getTable('monitoria_estudantes'),
            db.getTable('duvidas')
        ]);

        const mapDisciplinas = new Map(disciplinas.map(d => [Number(d.id), d.nome]));

        let monitores = usuarios.filter(u => normalizarTipo(u.tipo) === 'monitor');

        // Filtro de status
        if (status) {
            if (status === 'revogado') {
                monitores = monitores.filter(m => m.status_solicitacao === 'revogado');
            } else if (status === 'aprovado') {
                monitores = monitores.filter(m => (m.status_solicitacao || (m.ativo ? 'aprovado' : 'pendente')) === 'aprovado' && m.ativo !== false);
            } else if (status === 'pendente') {
                monitores = monitores.filter(m => m.status_solicitacao === 'pendente');
            } else {
                const ehAtivo = status === 'ativo';
                monitores = monitores.filter(m => (m.ativo !== false) === ehAtivo);
            }
        }

        // Filtro de disciplina
        if (disciplina_id) {
            const dIdNum = Number(disciplina_id);
            monitores = monitores.filter(m => {
                const discs = Array.isArray(m.disciplinas_atuacao) ? m.disciplinas_atuacao.map(Number) : [];
                return discs.includes(dIdNum);
            });
        }

        // Filtro de busca textual
        if (busca) {
            const termo = String(busca).toLowerCase().trim();
            monitores = monitores.filter(m =>
                (m.nome || '').toLowerCase().includes(termo) ||
                (m.email || '').toLowerCase().includes(termo)
            );
        }

        // Ordena por data de cadastro desc
        monitores.sort((a, b) => new Date(b.data_cadastro || 0) - new Date(a.data_cadastro || 0));

        const total = monitores.length;
        const pageNum = Math.max(1, Number(page));
        const limitNum = Math.min(50, Math.max(1, Number(limit)));
        const offset = (pageNum - 1) * limitNum;
        const paginado = monitores.slice(offset, offset + limitNum);

        const enriquecidos = paginado.map(m => {
            const discIds = Array.isArray(m.disciplinas_atuacao) ? m.disciplinas_atuacao.map(Number) : [];
            const discNomes = discIds.map(id => mapDisciplinas.get(id) || `Disciplina #${id}`);

            // Estudantes acompanhados ativos
            const estudantesQtd = vinculos.filter(v => Number(v.monitor_id) === Number(m.id) && v.status !== 'inativo').length;

            // Atendimentos realizados
            const atendimentosQtd = duvidas.filter(d =>
                Number(d.monitor_id) === Number(m.id) && d.resposta && String(d.resposta).trim().length > 0
            ).length;

            return {
                id: m.id,
                nome: m.nome,
                email: m.email,
                tipo: 'monitor',
                ativo: m.ativo !== false,
                status_solicitacao: m.status_solicitacao || (m.ativo ? 'aprovado' : 'pendente'),
                data_revogacao: m.data_revogacao || null,
                revogado_por_id: m.revogado_por_id || null,
                revogado_por_nome: m.revogado_por_nome || null,
                motivo_revogacao: m.motivo_revogacao || null,
                disciplinas_ids: discIds,
                disciplinas_nomes: discNomes,
                data_cadastro: m.data_cadastro || null,
                data_aprovacao: m.data_aprovacao || null,
                total_estudantes: estudantesQtd,
                total_atendimentos: atendimentosQtd
            };
        });

        res.json({
            sucesso: true,
            total,
            page: pageNum,
            limit: limitNum,
            total_paginas: Math.ceil(total / limitNum) || 1,
            paginacao: {
                total,
                pagina: pageNum,
                limite: limitNum,
                total_paginas: Math.ceil(total / limitNum) || 1
            },
            dados: enriquecidos,
            monitores: enriquecidos
        });

    } catch (erro) {
        console.error('[admin] Erro ao listar monitores:', erro);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao listar monitores.' });
    }
}

async function obterMonitor(req, res) {
    try {
        const id = Number(req.params.id);
        const [usuarios, disciplinas, vinculos, duvidas] = await Promise.all([
            db.getTable('usuarios'),
            db.getTable('disciplinas'),
            db.getTable('monitoria_estudantes'),
            db.getTable('duvidas')
        ]);

        const monitor = usuarios.find(u => Number(u.id) === id && normalizarTipo(u.tipo) === 'monitor');
        if (!monitor) {
            return res.status(404).json({ sucesso: false, mensagem: 'Monitor não encontrado.' });
        }

        const mapDisciplinas = new Map(disciplinas.map(d => [Number(d.id), d.nome]));
        const mapUsuarios = new Map(usuarios.map(u => [Number(u.id), u]));

        const discIds = Array.isArray(monitor.disciplinas_atuacao) ? monitor.disciplinas_atuacao.map(Number) : [];
        const discNomes = discIds.map(id => ({ id, nome: mapDisciplinas.get(id) || `Disciplina #${id}` }));

        // Estudantes vinculados
        const meusVinculos = vinculos.filter(v => Number(v.monitor_id) === id);
        const estudantesVinculados = meusVinculos.map(v => {
            const est = mapUsuarios.get(Number(v.estudante_id)) || {};
            return {
                vinculo_id: v.id,
                estudante_id: v.estudante_id,
                nome: est.nome || 'Estudante',
                email: est.email || '',
                disciplina_id: v.disciplina_id || null,
                disciplina_nome: v.disciplina_id ? (mapDisciplinas.get(Number(v.disciplina_id)) || 'Geral') : 'Geral',
                status: v.status || 'ativo',
                data_inicio: v.data_inicio || null,
                observacoes: v.observacoes || ''
            };
        });

        // Dúvidas atendidas pelo monitor
        const historicoDuvidas = duvidas
            .filter(d => Number(d.monitor_id) === id && d.resposta)
            .sort((a, b) => new Date(b.data_resposta || 0) - new Date(a.data_resposta || 0))
            .slice(0, 20)
            .map(d => {
                const est = mapUsuarios.get(Number(d.usuario_id)) || {};
                return {
                    id: d.id,
                    titulo: d.titulo,
                    disciplina_nome: mapDisciplinas.get(Number(d.disciplina_id)) || 'Geral',
                    estudante_nome: est.nome || 'Estudante',
                    data_resposta: d.data_resposta
                };
            });

        const monitorObj = {
            id: monitor.id,
            nome: monitor.nome,
            email: monitor.email,
            tipo: 'monitor',
            ativo: monitor.ativo !== false,
            status_solicitacao: monitor.status_solicitacao || (monitor.ativo ? 'aprovado' : 'pendente'),
            data_revogacao: monitor.data_revogacao || null,
            revogado_por_id: monitor.revogado_por_id || null,
            revogado_por_nome: monitor.revogado_por_nome || null,
            motivo_revogacao: monitor.motivo_revogacao || null,
            disciplinas: discNomes,
            disciplinas_detalhes: discNomes,
            disciplinas_nomes: discNomes.map(d => d.nome),
            data_cadastro: monitor.data_cadastro || null,
            data_aprovacao: monitor.data_aprovacao || null,
            estudantes_acompanhados: estudantesVinculados,
            historico_atendimentos: historicoDuvidas
        };

        res.json({
            sucesso: true,
            dados: monitorObj,
            monitor: monitorObj
        });

    } catch (erro) {
        console.error('[admin] Erro ao obter detalhes do monitor:', erro);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao buscar dados do monitor.' });
    }
}

async function criarMonitor(req, res) {
    try {
        const { nome, email, senha, disciplinas, disciplinas_atuacao } = req.body || {};

        if (!nome || String(nome).trim().length < 2) {
            return res.status(400).json({ sucesso: false, mensagem: 'Nome completo é obrigatório.' });
        }
        if (!email || !String(email).includes('@')) {
            return res.status(400).json({ sucesso: false, mensagem: 'Endereço de e-mail válido é obrigatório.' });
        }
        if (!senha || String(senha).length < 6) {
            return res.status(400).json({ sucesso: false, mensagem: 'A senha inicial deve ter no mínimo 6 caracteres.' });
        }

        const usuarios = await db.getTable('usuarios');
        const emailNorm = String(email).trim().toLowerCase();

        if (usuarios.some(u => (u.email || '').trim().toLowerCase() === emailNorm)) {
            return res.status(400).json({ sucesso: false, mensagem: 'Já existe um usuário cadastrado com este e-mail.' });
        }

        const senhaHash = await bcrypt.hash(String(senha), 10);
        const agora = new Date().toISOString();

        const discInput = disciplinas_atuacao !== undefined ? disciplinas_atuacao : disciplinas;
        let discArray = [];
        if (Array.isArray(discInput)) {
            discArray = discInput.map(Number).filter(n => !isNaN(n));
        } else if (discInput) {
            discArray = [Number(discInput)].filter(n => !isNaN(n));
        }

        const novoMonitor = {
            nome: String(nome).trim(),
            email: emailNorm,
            senha: senhaHash,
            tipo: 'monitor',
            status_solicitacao: 'aprovado',
            ativo: true,
            disciplinas_atuacao: discArray,
            data_cadastro: agora,
            data_aprovacao: agora,
            aprovado_por_id: req.usuarioAutenticado ? req.usuarioAutenticado.id : null,
            aprovado_por_nome: req.usuarioAutenticado ? req.usuarioAutenticado.nome : 'Administrador'
        };

        const resultado = await db.insert('usuarios', novoMonitor);

        // Auditoria
        try {
            await auditService.registrarAuditoria({
                usuario_id: req.usuarioAutenticado.id,
                admin_nome: req.usuarioAutenticado.nome,
                acao: 'CRIAR_MONITOR',
                detalhes: `Admin cadastrou novo monitor #${resultado.insertId}: ${novoMonitor.nome} (${novoMonitor.email})`,
                resultado: 'sucesso',
                ip: req.ip
            });
        } catch (_) { }

        const monitorCriado = {
            id: resultado.insertId,
            nome: novoMonitor.nome,
            email: novoMonitor.email,
            tipo: 'monitor',
            ativo: true,
            disciplinas_atuacao: discArray,
            data_cadastro: agora
        };

        res.status(201).json({
            sucesso: true,
            mensagem: 'Monitor cadastrado com sucesso!',
            dados: monitorCriado,
            monitor: monitorCriado
        });

    } catch (erro) {
        console.error('[admin] Erro ao cadastrar monitor:', erro);
        res.status(500).json({ sucesso: false, mensagem: 'Erro interno ao cadastrar monitor.' });
    }
}

async function editarMonitor(req, res) {
    try {
        const id = Number(req.params.id);
        const { nome, email, disciplinas } = req.body || {};

        const usuarios = await db.getTable('usuarios');
        const monitorIndex = usuarios.findIndex(u => Number(u.id) === id && normalizarTipo(u.tipo) === 'monitor');

        if (monitorIndex === -1) {
            return res.status(404).json({ sucesso: false, mensagem: 'Monitor não encontrado.' });
        }

        const monitorAtual = usuarios[monitorIndex];
        const monitorAtualizado = { ...monitorAtual };

        if (nome && String(nome).trim().length >= 2) {
            monitorAtualizado.nome = String(nome).trim();
        }

        if (email && String(email).includes('@')) {
            const emailNorm = String(email).trim().toLowerCase();
            const existeOutro = usuarios.some(u => Number(u.id) !== id && (u.email || '').trim().toLowerCase() === emailNorm);
            if (existeOutro) {
                return res.status(400).json({ sucesso: false, mensagem: 'Este e-mail já está em uso por outro usuário.' });
            }
            monitorAtualizado.email = emailNorm;
        }

        if (disciplinas !== undefined) {
            let discArray = [];
            if (Array.isArray(disciplinas)) {
                discArray = disciplinas.map(Number).filter(n => !isNaN(n));
            } else if (disciplinas) {
                discArray = [Number(disciplinas)].filter(n => !isNaN(n));
            }
            monitorAtualizado.disciplinas_atuacao = discArray;
        }

        // Garante que o perfil permaneça 'monitor'
        monitorAtualizado.tipo = 'monitor';

        await db.updateWhere('usuarios', u => Number(u.id) === id, () => monitorAtualizado);

        try {
            await auditService.registrarAuditoria({
                usuario_id: req.usuarioAutenticado.id,
                admin_nome: req.usuarioAutenticado.nome,
                acao: 'EDITAR_MONITOR',
                detalhes: `Admin atualizou dados do monitor #${id} (${monitorAtualizado.nome})`,
                resultado: 'sucesso',
                ip: req.ip
            });
        } catch (_) { }

        res.json({
            sucesso: true,
            mensagem: 'Dados do monitor atualizados com sucesso!',
            dados: {
                id: monitorAtualizado.id,
                nome: monitorAtualizado.nome,
                email: monitorAtualizado.email,
                disciplinas_atuacao: monitorAtualizado.disciplinas_atuacao || []
            },
            monitor: {
                id: monitorAtualizado.id,
                nome: monitorAtualizado.nome,
                email: monitorAtualizado.email,
                disciplinas_atuacao: monitorAtualizado.disciplinas_atuacao || []
            }
        });

    } catch (erro) {
        console.error('[admin] Erro ao editar monitor:', erro);
        res.status(500).json({ sucesso: false, mensagem: 'Erro interno ao editar monitor.' });
    }
}

async function alterarStatusMonitor(req, res) {
    try {
        const id = Number(req.params.id);
        const { ativo, status_solicitacao } = req.body || {};

        const statusPermitidos = ['pendente', 'aprovado', 'rejeitado', 'suspenso', 'revogado'];
        const temStatusValido = typeof status_solicitacao === 'string' && statusPermitidos.includes(status_solicitacao.trim().toLowerCase());

        if (typeof ativo !== 'boolean' && !temStatusValido) {
            return res.status(400).json({ sucesso: false, mensagem: 'O campo "ativo" (booleano) ou "status_solicitacao" válido é obrigatório.' });
        }

        const usuarios = await db.getTable('usuarios');
        const monitorIndex = usuarios.findIndex(u => Number(u.id) === id && normalizarTipo(u.tipo) === 'monitor');

        if (monitorIndex === -1) {
            return res.status(404).json({ sucesso: false, mensagem: 'Monitor não encontrado.' });
        }

        const monitorAtual = usuarios[monitorIndex];
        const statusNorm = temStatusValido ? status_solicitacao.trim().toLowerCase() : null;
        const novoAtivo = typeof ativo === 'boolean' ? ativo : (statusNorm === 'aprovado');

        const monitorAtualizado = { ...monitorAtual, ativo: novoAtivo };
        if (statusNorm) {
            monitorAtualizado.status_solicitacao = statusNorm;
            if (statusNorm === 'aprovado') {
                monitorAtualizado.data_aprovacao = monitorAtual.data_aprovacao || new Date().toISOString();
                monitorAtualizado.aprovado_por_id = req.usuarioAutenticado ? req.usuarioAutenticado.id : null;
                monitorAtualizado.aprovado_por_nome = req.usuarioAutenticado ? req.usuarioAutenticado.nome : null;
                monitorAtualizado.motivo_rejeicao = null;
            } else if (statusNorm === 'revogado') {
                monitorAtualizado.data_revogacao = new Date().toISOString();
                monitorAtualizado.revogado_por_id = req.usuarioAutenticado ? req.usuarioAutenticado.id : null;
                monitorAtualizado.revogado_por_nome = req.usuarioAutenticado ? req.usuarioAutenticado.nome : null;
            }
        } else if (novoAtivo && monitorAtual.status_solicitacao === 'pendente') {
            monitorAtualizado.status_solicitacao = 'aprovado';
            monitorAtualizado.data_aprovacao = new Date().toISOString();
            monitorAtualizado.aprovado_por_id = req.usuarioAutenticado ? req.usuarioAutenticado.id : null;
            monitorAtualizado.aprovado_por_nome = req.usuarioAutenticado ? req.usuarioAutenticado.nome : null;
            monitorAtualizado.motivo_rejeicao = null;
        }
        await db.updateWhere('usuarios', u => Number(u.id) === id, () => monitorAtualizado);

        try {
            await auditService.registrarAuditoria({
                usuario_id: req.usuarioAutenticado.id,
                admin_nome: req.usuarioAutenticado.nome,
                acao: novoAtivo ? 'ATIVAR_MONITOR' : 'DESATIVAR_MONITOR',
                detalhes: `Admin alterou status do monitor #${id} (${monitorAtualizado.nome}) para ${novoAtivo ? 'ATIVO' : 'INATIVO'}${statusNorm ? ` (${statusNorm})` : ''}`,
                resultado: 'sucesso',
                ip: req.ip
            });
        } catch (_) { }

        res.json({
            sucesso: true,
            mensagem: `Conta do monitor ${novoAtivo ? 'ativada' : 'desativada'} com sucesso!`,
            dados: { id, ativo: novoAtivo, status_solicitacao: monitorAtualizado.status_solicitacao },
            monitor: { id, ativo: novoAtivo, status_solicitacao: monitorAtualizado.status_solicitacao },
            ativo: novoAtivo
        });

    } catch (erro) {
        console.error('[admin] Erro ao alterar status do monitor:', erro);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao alterar status da conta do monitor.' });
    }
}

async function vincularEstudanteMonitor(req, res) {
    try {
        const monitorId = Number(req.params.id);
        const { estudante_id, disciplina_id, observacoes } = req.body || {};

        if (!estudante_id) {
            return res.status(400).json({ sucesso: false, mensagem: 'ID do estudante é obrigatório.' });
        }

        const [usuarios, vinculos] = await Promise.all([
            db.getTable('usuarios'),
            db.getTable('monitoria_estudantes')
        ]);

        const monitor = usuarios.find(u => Number(u.id) === monitorId && normalizarTipo(u.tipo) === 'monitor');
        if (!monitor) {
            return res.status(404).json({ sucesso: false, mensagem: 'Monitor não encontrado.' });
        }

        const estudante = usuarios.find(u => Number(u.id) === Number(estudante_id) && normalizarTipo(u.tipo) === 'estudante');
        if (!estudante) {
            return res.status(404).json({ sucesso: false, mensagem: 'Estudante válido não encontrado.' });
        }

        // Verifica se vínculo já existe ativo
        const jaExiste = vinculos.some(v =>
            Number(v.monitor_id) === monitorId &&
            Number(v.estudante_id) === Number(estudante_id) &&
            v.status !== 'inativo'
        );
        if (jaExiste) {
            return res.status(400).json({ sucesso: false, mensagem: 'Este estudante já está associado a este monitor.' });
        }

        const novoVinculo = {
            monitor_id: monitorId,
            estudante_id: Number(estudante_id),
            disciplina_id: disciplina_id ? Number(disciplina_id) : null,
            status: 'ativo',
            data_inicio: new Date().toISOString(),
            observacoes: observacoes ? String(observacoes).trim() : ''
        };

        const resInsert = await db.insert('monitoria_estudantes', novoVinculo);

        try {
            await auditService.registrarAuditoria({
                usuario_id: req.usuarioAutenticado.id,
                admin_nome: req.usuarioAutenticado.nome,
                acao: 'VINCULAR_ESTUDANTE_MONITOR',
                detalhes: `Admin vinculou o estudante #${estudante_id} (${estudante.nome}) ao monitor #${monitorId} (${monitor.nome})`,
                resultado: 'sucesso',
                ip: req.ip
            });
        } catch (_) { }

        try {
            await db.insert('notificacoes', {
                usuario_id: monitorId,
                titulo: 'Novo estudante vinculado',
                mensagem: `A administração vinculou o estudante ${estudante.nome} ao seu acompanhamento pedagógico.`,
                tipo: 'admin',
                lida: false,
                link: '#acompanhamento',
                data_criacao: new Date().toISOString()
            });
        } catch (_) { }

        const vinculoCriado = { id: resInsert.insertId, ...novoVinculo };
        res.status(201).json({
            sucesso: true,
            mensagem: 'Estudante vinculado com sucesso ao monitor!',
            dados: vinculoCriado,
            vinculo: vinculoCriado
        });

    } catch (erro) {
        console.error('[admin] Erro ao vincular estudante ao monitor:', erro);
        res.status(500).json({ sucesso: false, mensagem: 'Erro interno ao vincular estudante ao monitor.' });
    }
}

async function desvincularEstudanteMonitor(req, res) {
    try {
        const monitorId = Number(req.params.id);
        const vinculoId = Number(req.params.vinculoId || req.params.estudanteId);

        const vinculos = await db.getTable('monitoria_estudantes');
        const vinculo = vinculos.find(v =>
            Number(v.monitor_id) === monitorId &&
            (Number(v.id) === vinculoId || Number(v.estudante_id) === vinculoId)
        );

        if (!vinculo) {
            return res.status(404).json({ sucesso: false, mensagem: 'Vínculo de monitoria não encontrado.' });
        }

        await db.deleteWhere('monitoria_estudantes', v => Number(v.id) === Number(vinculo.id));

        try {
            await auditService.registrarAuditoria({
                usuario_id: req.usuarioAutenticado.id,
                admin_nome: req.usuarioAutenticado.nome,
                acao: 'DESVINCULAR_ESTUDANTE_MONITOR',
                detalhes: `Admin removeu vínculo #${vinculo.id} do estudante #${vinculo.estudante_id} com o monitor #${monitorId}`,
                resultado: 'sucesso',
                ip: req.ip
            });
        } catch (_) { }

        res.json({
            sucesso: true,
            mensagem: 'Vínculo de acompanhamento removido com sucesso!'
        });

    } catch (erro) {
        console.error('[admin] Erro ao desvincular estudante do monitor:', erro);
        res.status(500).json({ sucesso: false, mensagem: 'Erro interno ao desvincular estudante.' });
    }
}

module.exports = {
    // 1. Visão Geral
    visaoGeral,

    // 2. Usuários
    listarUsuarios,
    verUsuario,
    detalhesUsuario,
    criarUsuario,
    alterarPerfil,
    alterarStatusConta,

    // 3. Conteúdos (Disciplinas e Assuntos)
    listarDisciplinas,
    criarDisciplina,
    editarDisciplina,
    excluirDisciplina,
    listarAssuntos,
    criarAssunto,
    editarAssunto,
    excluirAssunto,
    obterQuestao,

    // 4. Redações
    listarRedacoes,
    verRedacao,

    // 5. Suporte
    listarSuporte,
    verSuporte,
    atualizarSuporte,

    // 6. Monitoramento
    saudeSistema,
    listarLogsAuditoria,
    listarLogsErros,
    limparLogsErros,

    // 7. Configurações
    obterConfiguracoes,
    atualizarConfiguracoes,

    // 8. Monitores
    estatisticasMonitores,
    listarMonitores,
    listarSolicitacoesMonitores,
    obterMonitor,
    criarMonitor,
    editarMonitor,
    alterarStatusMonitor,
    aprovarMonitor,
    rejeitarMonitor,
    suspenderMonitor,
    reativarMonitor,
    revogarMonitor,
    excluirMonitor,
    vincularEstudanteMonitor,
    desvincularEstudanteMonitor
};

// ============================================================
// LISTAGEM DE SOLICITAÇÕES DE MONITORES
// GET /api/admin/monitores/solicitacoes?status=pendente|aprovado|rejeitado|suspenso|revogado
// ============================================================
async function listarSolicitacoesMonitores(req, res) {
    try {
        const { status } = req.query;
        const usuarios = await db.getTable('usuarios');
        let monitores = usuarios.filter(u => u.tipo === 'monitor');

        if (status && ['pendente', 'aprovado', 'rejeitado', 'suspenso', 'revogado'].includes(status)) {
            monitores = monitores.filter(u => u.status_solicitacao === status);
        }

        const disciplinas = await db.getTable('disciplinas').catch(() => []);
        const disciplinaMap = {};
        disciplinas.forEach(d => { disciplinaMap[d.id] = d.nome; });

        const resultado = monitores.map(m => ({
            id: m.id,
            nome: m.nome,
            email: m.email,
            status_solicitacao: m.status_solicitacao || (m.ativo ? 'aprovado' : 'pendente'),
            disciplinas_atuacao: (m.disciplinas_atuacao || []).map(id => ({
                id,
                nome: disciplinaMap[id] || `Disciplina ${id}`
            })),
            apresentacao_pessoal: m.apresentacao_pessoal || '',
            data_solicitacao: m.data_solicitacao || m.data_cadastro,
            data_aprovacao: m.data_aprovacao || null,
            aprovado_por_nome: m.aprovado_por_nome || null,
            motivo_rejeicao: m.motivo_rejeicao || null,
            ativo: m.ativo !== false
        }));

        // Ordenar: pendentes primeiro, depois por data mais recente
        resultado.sort((a, b) => {
            const ordem = { pendente: 0, aprovado: 1, suspenso: 2, rejeitado: 3 };
            const oa = ordem[a.status_solicitacao] ?? 4;
            const ob = ordem[b.status_solicitacao] ?? 4;
            if (oa !== ob) return oa - ob;
            return new Date(b.data_solicitacao) - new Date(a.data_solicitacao);
        });

        return res.json({
            sucesso: true,
            solicitacoes: resultado,
            total: resultado.length
        });
    } catch (erro) {
        console.error('[listarSolicitacoesMonitores] Erro:', erro.message);
        return res.status(500).json({ sucesso: false, mensagem: 'Erro ao listar solicitações.' });
    }
}

// ============================================================
// APROVAR MONITOR
// POST /api/admin/monitores/:id/aprovar
// ============================================================
async function aprovarMonitor(req, res) {
    try {
        const id = Number(req.params.id);
        if (!id || isNaN(id)) {
            return res.status(400).json({ sucesso: false, mensagem: 'ID inválido.' });
        }

        const usuarios = await db.getTable('usuarios');
        const monitor = usuarios.find(u => Number(u.id) === id && normalizarTipo(u.tipo) === 'monitor');

        if (!monitor) {
            return res.status(404).json({ sucesso: false, mensagem: 'Monitor não encontrado.' });
        }

        if (monitor.status_solicitacao === 'aprovado') {
            return res.status(409).json({ sucesso: false, mensagem: 'Monitor já está aprovado.' });
        }

        const admin = req.usuarioAutenticado;
        if (!admin || normalizarTipo(admin.tipo) !== 'admin') {
            return res.status(403).json({ sucesso: false, mensagem: 'Apenas administradores podem aprovar solicitações.' });
        }

        if (id === Number(admin.id)) {
            return res.status(403).json({
                sucesso: false,
                mensagem: 'Você não pode aprovar sua própria solicitação.'
            });
        }

        await db.updateWhere('usuarios', u => Number(u.id) === id, u => ({
            ...u,
            tipo: 'monitor',
            status_solicitacao: 'aprovado',
            ativo: true,
            data_aprovacao: new Date().toISOString(),
            aprovado_por_id: admin.id,
            aprovado_por_nome: admin.nome,
            motivo_rejeicao: null
        }));

        try {
            await auditService.registrarAuditoria({
                usuario_id: admin.id,
                admin_nome: admin.nome,
                acao: 'APROVAR_MONITOR',
                detalhes: `Monitor ID ${id} (${monitor.email}) aprovado`,
                resultado: 'sucesso',
                ip: req.ip || 'desconhecido'
            });
        } catch (_) { }

        try {
            await db.insert('notificacoes', {
                usuario_id: id,
                titulo: 'Cadastro aprovado pela administração',
                mensagem: 'Sua solicitação de atuação como monitor pedagógico foi aprovada! Você já pode atender dúvidas, corrigir redações e acompanhar seus estudantes.',
                tipo: 'admin',
                lida: false,
                link: '#visao-geral',
                data_criacao: new Date().toISOString()
            });
        } catch (_) { }

        return res.json({ sucesso: true, mensagem: 'Monitor aprovado com sucesso.' });
    } catch (erro) {
        console.error('[aprovarMonitor] Erro:', erro.message);
        return res.status(500).json({ sucesso: false, mensagem: 'Erro ao aprovar monitor.' });
    }
}

// ============================================================
// REJEITAR MONITOR
// POST /api/admin/monitores/:id/rejeitar
// Body: { motivo } (opcional)
// ============================================================
async function rejeitarMonitor(req, res) {
    try {
        const id = Number(req.params.id);
        if (!id || isNaN(id)) {
            return res.status(400).json({ sucesso: false, mensagem: 'ID inválido.' });
        }

        const usuarios = await db.getTable('usuarios');
        const monitor = usuarios.find(u => Number(u.id) === id && normalizarTipo(u.tipo) === 'monitor');

        if (!monitor) {
            return res.status(404).json({ sucesso: false, mensagem: 'Monitor não encontrado.' });
        }

        const admin = req.usuarioAutenticado;
        if (!admin || normalizarTipo(admin.tipo) !== 'admin') {
            return res.status(403).json({ sucesso: false, mensagem: 'Apenas administradores podem rejeitar solicitações.' });
        }

        if (id === Number(admin.id)) {
            return res.status(403).json({
                sucesso: false,
                mensagem: 'Você não pode rejeitar sua própria conta.'
            });
        }

        const motivo = req.body && req.body.motivo ? String(req.body.motivo).trim() : '';

        await db.updateWhere('usuarios', u => Number(u.id) === id, u => ({
            ...u,
            tipo: 'monitor',
            status_solicitacao: 'rejeitado',
            ativo: false,
            motivo_rejeicao: motivo || 'Solicitação não atende aos critérios da plataforma.',
            data_rejeicao: new Date().toISOString(),
            rejeitado_por_id: admin.id,
            rejeitado_por_nome: admin.nome
        }));

        try {
            await auditService.registrarAuditoria({
                usuario_id: admin.id,
                admin_nome: admin.nome,
                acao: 'REJEITAR_MONITOR',
                detalhes: `Monitor ID ${id} (${monitor.email}) rejeitado. Motivo: ${motivo || 'Não informado'}`,
                resultado: 'sucesso',
                ip: req.ip || 'desconhecido'
            });
        } catch (_) { }

        return res.json({ sucesso: true, mensagem: 'Solicitação rejeitada.' });
    } catch (erro) {
        console.error('[rejeitarMonitor] Erro:', erro.message);
        return res.status(500).json({ sucesso: false, mensagem: 'Erro ao rejeitar monitor.' });
    }
}

// ============================================================
// SUSPENDER MONITOR
// POST /api/admin/monitores/:id/suspender
// Body: { motivo } (opcional)
// ============================================================
async function suspenderMonitor(req, res) {
    try {
        const id = Number(req.params.id);
        if (!id || isNaN(id)) {
            return res.status(400).json({ sucesso: false, mensagem: 'ID inválido.' });
        }

        const usuarios = await db.getTable('usuarios');
        const monitor = usuarios.find(u => Number(u.id) === id && normalizarTipo(u.tipo) === 'monitor');

        if (!monitor) {
            return res.status(404).json({ sucesso: false, mensagem: 'Monitor não encontrado.' });
        }

        if (monitor.status_solicitacao !== 'aprovado') {
            return res.status(409).json({ sucesso: false, mensagem: 'Apenas monitores aprovados podem ser suspensos.' });
        }

        const motivo = req.body && req.body.motivo ? String(req.body.motivo).trim() : '';
        const admin = req.usuarioAutenticado;

        await db.updateWhere('usuarios', u => Number(u.id) === id, u => ({
            ...u,
            status_solicitacao: 'suspenso',
            ativo: false,
            motivo_rejeicao: motivo || 'Conta suspensa pelo administrador.'
        }));

        try {
            await auditService.registrarAuditoria({
                usuario_id: admin.id,
                admin_nome: admin.nome,
                acao: 'SUSPENDER_MONITOR',
                detalhes: `Monitor ID ${id} (${monitor.email}) suspenso. Motivo: ${motivo || 'Não informado'}`,
                resultado: 'sucesso',
                ip: req.ip || 'desconhecido'
            });
        } catch (_) { }

        return res.json({ sucesso: true, mensagem: 'Monitor suspenso com sucesso.' });
    } catch (erro) {
        console.error('[suspenderMonitor] Erro:', erro.message);
        return res.status(500).json({ sucesso: false, mensagem: 'Erro ao suspender monitor.' });
    }
}

// ============================================================
// REATIVAR MONITOR
// POST /api/admin/monitores/:id/reativar
// ============================================================
async function reativarMonitor(req, res) {
    try {
        const id = Number(req.params.id);
        if (!id || isNaN(id)) {
            return res.status(400).json({ sucesso: false, mensagem: 'ID inválido.' });
        }

        const usuarios = await db.getTable('usuarios');
        const monitor = usuarios.find(u => Number(u.id) === id && normalizarTipo(u.tipo) === 'monitor');

        if (!monitor) {
            return res.status(404).json({ sucesso: false, mensagem: 'Monitor não encontrado.' });
        }

        if (monitor.status_solicitacao === 'aprovado' && monitor.ativo) {
            return res.status(409).json({ sucesso: false, mensagem: 'Monitor já está ativo.' });
        }

        const admin = req.usuarioAutenticado;
        await db.updateWhere('usuarios', u => Number(u.id) === id, u => ({
            ...u,
            status_solicitacao: 'aprovado',
            ativo: true,
            data_aprovacao: u.data_aprovacao || new Date().toISOString(),
            aprovado_por_id: u.aprovado_por_id || admin.id,
            aprovado_por_nome: u.aprovado_por_nome || admin.nome,
            motivo_rejeicao: null
        }));

        try {
            await auditService.registrarAuditoria({
                usuario_id: admin.id,
                admin_nome: admin.nome,
                acao: 'REATIVAR_MONITOR',
                detalhes: `Monitor ID ${id} (${monitor.email}) reativado`,
                resultado: 'sucesso',
                ip: req.ip || 'desconhecido'
            });
        } catch (_) { }

        return res.json({ sucesso: true, mensagem: 'Monitor reativado com sucesso.' });
    } catch (erro) {
        console.error('[reativarMonitor] Erro:', erro.message);
        return res.status(500).json({ sucesso: false, mensagem: 'Erro ao reativar monitor.' });
    }
}

// ============================================================
// REVOGAR ACESSO DO MONITOR
// POST /api/admin/monitores/:id/revogar
// Body: { motivo } (opcional)
// ============================================================
async function revogarMonitor(req, res) {
    try {
        const id = Number(req.params.id);
        if (!id || isNaN(id)) {
            return res.status(400).json({ sucesso: false, mensagem: 'ID inválido.' });
        }

        const admin = req.usuarioAutenticado;
        if (!admin || normalizarTipo(admin.tipo) !== 'admin') {
            return res.status(403).json({
                sucesso: false,
                mensagem: 'Apenas administradores podem revogar acessos de monitores.'
            });
        }

        if (id === Number(admin.id)) {
            return res.status(403).json({
                sucesso: false,
                mensagem: 'Você não pode revogar o acesso da sua própria conta.'
            });
        }

        const usuarios = await db.getTable('usuarios');
        const monitor = usuarios.find(u => Number(u.id) === id);

        if (!monitor) {
            return res.status(404).json({ sucesso: false, mensagem: 'Monitor não encontrado.' });
        }

        if (normalizarTipo(monitor.tipo) !== 'monitor') {
            return res.status(400).json({
                sucesso: false,
                mensagem: 'A conta informada não pertence ao perfil de monitor.'
            });
        }

        const statusAtual = monitor.status_solicitacao || (monitor.ativo ? 'aprovado' : 'pendente');
        if (statusAtual !== 'aprovado') {
            return res.status(409).json({
                sucesso: false,
                mensagem: 'Apenas monitores com status aprovado podem ter o acesso revogado.'
            });
        }

        const motivo = req.body && req.body.motivo
            ? String(req.body.motivo).trim()
            : 'Acesso revogado pelo administrador.';
        const agora = new Date().toISOString();

        await db.updateWhere('usuarios', u => Number(u.id) === id, u => ({
            ...u,
            status_solicitacao: 'revogado',
            ativo: false,
            data_revogacao: agora,
            revogado_por_id: admin.id,
            revogado_por_nome: admin.nome,
            motivo_revogacao: motivo
        }));

        try {
            await auditService.registrarAuditoria({
                adminId: admin.id,
                adminNome: admin.nome,
                acao: 'REVOGAR_ACESSO_MONITOR',
                detalhes: {
                    monitor_id: monitor.id,
                    monitor_nome: monitor.nome,
                    monitor_email: monitor.email,
                    motivo
                },
                monitor_id: monitor.id,
                monitor_nome: monitor.nome,
                resultado: 'sucesso',
                ip: req.ip || 'desconhecido'
            });
        } catch (_) { }

        return res.json({
            sucesso: true,
            mensagem: 'Acesso do monitor revogado com sucesso.'
        });
    } catch (erro) {
        console.error('[revogarMonitor] Erro:', erro.message);
        return res.status(500).json({ sucesso: false, mensagem: 'Erro ao revogar acesso do monitor.' });
    }
}

// ============================================================
// EXCLUIR MONITOR (Preservação histórica — Exclusão Lógica / Revogação)
// DELETE /api/admin/monitores/:id
// ============================================================
async function excluirMonitor(req, res) {
    try {
        const id = Number(req.params.id);
        if (!id || isNaN(id)) {
            return res.status(400).json({ sucesso: false, mensagem: 'ID inválido.' });
        }

        const admin = req.usuarioAutenticado;
        if (!admin || normalizarTipo(admin.tipo) !== 'admin') {
            return res.status(403).json({ sucesso: false, mensagem: 'Apenas administradores podem executar esta ação.' });
        }

        if (id === Number(admin.id)) {
            return res.status(403).json({ sucesso: false, mensagem: 'Você não pode excluir sua própria conta.' });
        }

        const usuarios = await db.getTable('usuarios');
        const monitor = usuarios.find(u => Number(u.id) === id && normalizarTipo(u.tipo) === 'monitor');

        if (!monitor) {
            return res.status(404).json({ sucesso: false, mensagem: 'Monitor não encontrado.' });
        }

        const agora = new Date().toISOString();

        // Sempre preserva histórico cadastral e de atendimentos
        await db.updateWhere('usuarios', u => Number(u.id) === id, u => ({
            ...u,
            ativo: false,
            status_solicitacao: 'revogado',
            data_revogacao: agora,
            revogado_por_id: admin.id,
            revogado_por_nome: admin.nome,
            motivo_revogacao: 'Excluído/Revogado via interface administrativa.'
        }));

        try {
            await auditService.registrarAuditoria({
                adminId: admin.id,
                adminNome: admin.nome,
                acao: 'REVOGAR_ACESSO_MONITOR',
                detalhes: {
                    monitor_id: monitor.id,
                    monitor_nome: monitor.nome,
                    monitor_email: monitor.email,
                    motivo: 'Exclusão lógica preservando histórico'
                },
                monitor_id: monitor.id,
                monitor_nome: monitor.nome,
                resultado: 'sucesso',
                ip: req.ip || 'desconhecido'
            });
        } catch (_) { }

        return res.json({ sucesso: true, mensagem: 'Acesso do monitor revogado e histórico preservado com sucesso.' });
    } catch (erro) {
        console.error('[excluirMonitor] Erro:', erro.message);
        return res.status(500).json({ sucesso: false, mensagem: 'Erro ao processar exclusão lógica do monitor.' });
    }
}
