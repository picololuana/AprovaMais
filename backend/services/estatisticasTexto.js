// ============================================================
// estatisticasTexto.js — Cálculo determinístico de métricas textuais
// e identificação de conectivos / operadores argumentativos (Aprova+)
// ============================================================

'use strict';

// Dicionário curado de conectivos e operadores argumentativos da Língua Portuguesa
const CONECTIVOS_PADRAO = [
    // Operadores de Adição / Continuidade
    { termo: 'além disso', tipo: 'Adição' },
    { termo: 'além do mais', tipo: 'Adição' },
    { termo: 'ademais', tipo: 'Adição' },
    { termo: 'outrossim', tipo: 'Adição' },
    { termo: 'bem como', tipo: 'Adição' },
    { termo: 'não apenas', tipo: 'Adição' },
    { termo: 'não somente', tipo: 'Adição' },
    { termo: 'mas também', tipo: 'Adição' },
    { termo: 'do mesmo modo', tipo: 'Adição' },
    { termo: 'da mesma forma', tipo: 'Adição' },

    // Operadores de Oposição / Contraste / Adversidade
    { termo: 'no entanto', tipo: 'Oposição' },
    { termo: 'por outro lado', tipo: 'Oposição' },
    { termo: 'em contrapartida', tipo: 'Oposição' },
    { termo: 'não obstante', tipo: 'Oposição' },
    { termo: 'porém', tipo: 'Oposição' },
    { termo: 'contudo', tipo: 'Oposição' },
    { termo: 'todavia', tipo: 'Oposição' },
    { termo: 'entretanto', tipo: 'Oposição' },

    // Operadores de Conclusão / Fechamento
    { termo: 'portanto', tipo: 'Conclusão' },
    { termo: 'por conseguinte', tipo: 'Conclusão' },
    { termo: 'dessa forma', tipo: 'Conclusão' },
    { termo: 'desse modo', tipo: 'Conclusão' },
    { termo: 'sendo assim', tipo: 'Conclusão' },
    { termo: 'diante disso', tipo: 'Conclusão' },
    { termo: 'em vista disso', tipo: 'Conclusão' },
    { termo: 'por isso', tipo: 'Conclusão' },
    { termo: 'em suma', tipo: 'Conclusão' },
    { termo: 'assim', tipo: 'Conclusão' },
    { termo: 'logo', tipo: 'Conclusão' },

    // Operadores de Causa / Explicação
    { termo: 'visto que', tipo: 'Causa/Explicação' },
    { termo: 'já que', tipo: 'Causa/Explicação' },
    { termo: 'uma vez que', tipo: 'Causa/Explicação' },
    { termo: 'dado que', tipo: 'Causa/Explicação' },
    { termo: 'haja vista', tipo: 'Causa/Explicação' },
    { termo: 'tendo em vista', tipo: 'Causa/Explicação' },
    { termo: 'em virtude de', tipo: 'Causa/Explicação' },
    { termo: 'por causa de', tipo: 'Causa/Explicação' },
    { termo: 'devido a', tipo: 'Causa/Explicação' },
    { termo: 'porque', tipo: 'Causa/Explicação' },
    { termo: 'pois', tipo: 'Causa/Explicação' },

    // Operadores de Concessão
    { termo: 'embora', tipo: 'Concessão' },
    { termo: 'ainda que', tipo: 'Concessão' },
    { termo: 'mesmo que', tipo: 'Concessão' },
    { termo: 'apesar de', tipo: 'Concessão' },
    { termo: 'posto que', tipo: 'Concessão' },
    { termo: 'conquanto', tipo: 'Concessão' },
    { termo: 'a despeito de', tipo: 'Concessão' },

    // Operadores de Conformidade e Exemplificação
    { termo: 'de acordo com', tipo: 'Conformidade' },
    { termo: 'conforme', tipo: 'Conformidade' },
    { termo: 'segundo', tipo: 'Conformidade' },
    { termo: 'consoante', tipo: 'Conformidade' },
    { termo: 'a exemplo de', tipo: 'Exemplificação' },
    { termo: 'por exemplo', tipo: 'Exemplificação' },

    // Operadores de Proporção e Tempo
    { termo: 'à medida que', tipo: 'Proporção' },
    { termo: 'à proporção que', tipo: 'Proporção' },
    { termo: 'enquanto', tipo: 'Tempo' },

    // Operadores de Finalidade
    { termo: 'a fim de', tipo: 'Finalidade' },
    { termo: 'com o objetivo de', tipo: 'Finalidade' },
    { termo: 'com o intuito de', tipo: 'Finalidade' },
    { termo: 'com o fito de', tipo: 'Finalidade' },
    { termo: 'para que', tipo: 'Finalidade' },

    // Organizadores Textuais / Interparágrafos
    { termo: 'em primeiro lugar', tipo: 'Organização' },
    { termo: 'em primeira análise', tipo: 'Organização' },
    { termo: 'primeiramente', tipo: 'Organização' },
    { termo: 'em segundo lugar', tipo: 'Organização' },
    { termo: 'em segunda análise', tipo: 'Organização' },
    { termo: 'sob essa ótica', tipo: 'Organização' },
    { termo: 'nesse sentido', tipo: 'Organização' },
    { termo: 'nesse contexto', tipo: 'Organização' },
    { termo: 'por fim', tipo: 'Organização' },
    { termo: 'finalmente', tipo: 'Organização' }
];

// Ordena expressões mais longas primeiro para evitar sobreposição parcial
const CONECTIVOS_ORDENADOS = [...CONECTIVOS_PADRAO].sort(
    (a, b) => b.termo.length - a.termo.length
);

/**
 * Identifica e contabiliza conectivos presentes no texto.
 * @param {string} texto
 * @returns {object}
 */
function identificarConectivos(texto) {
    const textoNormal = String(texto || '')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '');

    const mapaContagem = new Map();
    let totalIdentificados = 0;

    for (const c of CONECTIVOS_ORDENADOS) {
        const termoSemAcento = c.termo
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '');

        // Cria regex com limite de palavra
        const padrao = new RegExp(`\\b${termoSemAcento.replace(/\s+/g, '\\s+')}\\b`, 'gi');
        const correspondencias = textoNormal.match(padrao);

        if (correspondencias && correspondencias.length > 0) {
            const qtd = correspondencias.length;
            totalIdentificados += qtd;
            mapaContagem.set(c.termo, {
                termo: c.termo,
                tipo: c.tipo,
                contagem: qtd
            });
        }
    }

    const lista = Array.from(mapaContagem.values())
        .sort((a, b) => b.contagem - a.contagem || a.termo.localeCompare(b.termo));

    const totalUnicos = lista.length;

    let avaliacaoCoesiva = 'Inicial';
    if (totalUnicos >= 7 && totalIdentificados >= 10) {
        avaliacaoCoesiva = 'Avançado';
    } else if (totalUnicos >= 4 && totalIdentificados >= 5) {
        avaliacaoCoesiva = 'Bom';
    } else if (totalUnicos >= 2) {
        avaliacaoCoesiva = 'Em desenvolvimento';
    }

    return {
        total_conectivos: totalIdentificados,
        conectivos_unicos: totalUnicos,
        avaliacao_repertorio: avaliacaoCoesiva,
        principais_conectivos: lista.slice(0, 15),
        todos_conectivos: lista
    };
}

/**
 * Extrai métricas textuais determinísticas do texto original.
 * @param {string} textoOriginal
 * @returns {object}
 */
function extrairEstatisticasTexto(textoOriginal) {
    const texto = String(textoOriginal || '').trim();

    if (!texto) {
        return {
            caracteres_com_espaco: 0,
            caracteres_sem_espaco: 0,
            total_palavras: 0,
            total_frases: 0,
            total_paragrafos: 0,
            palavras_distintas: 0,
            media_palavras_por_frase: 0,
            media_palavras_por_paragrafo: 0,
            densidade_lexical_percentual: 0,
            conectivos: {
                total_conectivos: 0,
                conectivos_unicos: 0,
                avaliacao_repertorio: 'Inicial',
                principais_conectivos: [],
                todos_conectivos: []
            }
        };
    }

    const caracteres_com_espaco = texto.length;
    const caracteres_sem_espaco = texto.replace(/\s+/g, '').length;

    // Palavras individuais (inclui termos com hífen como "socioeconômico")
    const palavras = texto.match(/[\p{L}\p{N}]+(?:[-'’][\p{L}\p{N}]+)*/gu) || [];
    const total_palavras = palavras.length;
    const palavras_distintas = new Set(palavras.map(p => p.toLowerCase())).size;

    // Parágrafos reais (linhas não-vazias separadas por quebra de linha)
    const paragrafos = texto.split(/\r?\n+/).map(p => p.trim()).filter(Boolean);
    const total_paragrafos = Math.max(1, paragrafos.length);

    // Frases / períodos sintáticos com tratamento de abreviações e números
    let tFrases = texto;
    // Reticências
    tFrases = tFrases.replace(/\.{3,}|…/g, ' [RETICENCIAS] ');
    // Números com ponto decimal / milhar
    tFrases = tFrases.replace(/(\d+)[.,](\d+)/g, '$1_NUM_$2');

    // Abreviações usuais em textos formais em português
    const abrevs = [
        'dr', 'dra', 'sr', 'sra', 'prof', 'profa', 'etc', 'ex', 'p.ex',
        'art', 'fig', 'cap', 'mec', 'inep', 'enem', 'onu', 'oms', 'aprox',
        'dept', 'ed', 'hab', 'km', 'sec', 'século', 'v'
    ];
    for (const ab of abrevs) {
        const re = new RegExp(`\\b${ab}\\.`, 'gi');
        tFrases = tFrases.replace(re, `${ab}_PONTO`);
    }

    const frases = tFrases
        .split(/[.!?]+/)
        .map(f => f.trim())
        .filter(f => f.length > 2);

    const total_frases = Math.max(1, frases.length);

    const media_palavras_por_frase = total_frases > 0
        ? Number((total_palavras / total_frases).toFixed(1))
        : total_palavras;

    const media_palavras_por_paragrafo = total_paragrafos > 0
        ? Number((total_palavras / total_paragrafos).toFixed(1))
        : total_palavras;

    const densidade_lexical_percentual = total_palavras > 0
        ? Number(((palavras_distintas / total_palavras) * 100).toFixed(1))
        : 0;

    const conectivos = identificarConectivos(texto);

    return {
        caracteres_com_espaco,
        caracteres_sem_espaco,
        total_palavras,
        total_frases,
        total_paragrafos,
        palavras_distintas,
        media_palavras_por_frase,
        media_palavras_por_paragrafo,
        densidade_lexical_percentual,
        conectivos
    };
}

module.exports = {
    extrairEstatisticasTexto,
    calcularEstatisticasTexto: extrairEstatisticasTexto,
    identificarConectivos,
    CONECTIVOS_PADRAO
};

