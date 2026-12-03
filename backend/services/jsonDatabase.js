const fs = require('fs');
const path = require('path');

// Caminho principal para o arquivo JSON no data/dados.json
const DATA_DIR = path.join(__dirname, '../../data');
const DB_PATH = path.join(DATA_DIR, 'dados.json');

// Fila de gravação para garantir que requisições concorrentes não corrompam o arquivo
let writeQueue = Promise.resolve();

/**
 * Serializa operações de escrita
 */
function serializeWrite(operation) {
    const next = writeQueue.then(async () => {
        return await operation();
    });
    // Evita interrupção da fila caso uma operação falhe
    writeQueue = next.catch(() => {});
    return next;
}

/**
 * Garante que o diretório e o arquivo JSON existam
 */
function ensureDbExists() {
    if (!fs.existsSync(DATA_DIR)) {
        fs.mkdirSync(DATA_DIR, { recursive: true });
    }

    if (!fs.existsSync(DB_PATH)) {
        // Cria a estrutura padrão inicial com as 11 tabelas.
        const defaultDb = {
            database: 'aprova_plus',
            description: 'Banco de dados local em formato JSON do Aprova+',
            tables: {
                usuarios: { columns: {}, data: [] },
                disciplinas: { columns: {}, data: [] },
                assuntos: { columns: {}, foreign_keys: [], data: [] },
                questoes: { columns: {}, foreign_keys: [], data: [] },
                respostas: { columns: {}, foreign_keys: [], data: [] },
                estudos: { columns: {}, foreign_keys: [], data: [] },
                metas: { columns: {}, foreign_keys: [], data: [] },
                redacoes: { columns: {}, foreign_keys: [], data: [] },
                duvidas: { columns: {}, foreign_keys: [], data: [] },
                conteudos: { columns: {}, foreign_keys: [], data: [] },
                recomendacoes: { columns: {}, foreign_keys: [], data: [] },
                suporte: { columns: {}, foreign_keys: [], data: [] },
                logs_auditoria: { columns: {}, data: [] },
                logs_erros: { columns: {}, data: [] },
                configuracoes: { columns: {}, data: [] }
            }
        };
        fs.writeFileSync(DB_PATH, JSON.stringify(defaultDb, null, 4), 'utf-8');
    }
}

/**
 * Lê os dados do banco JSON
 */
async function readData() {
    ensureDbExists();
    const content = await fs.promises.readFile(DB_PATH, 'utf-8');
    try {
        const parsed = JSON.parse(content);
        if (parsed && parsed.tables) {
            if (!parsed.tables.diagnosticos) {
                parsed.tables.diagnosticos = { columns: {}, data: [] };
            }
            if (!parsed.tables.planos_diagnostico) {
                parsed.tables.planos_diagnostico = { columns: {}, data: [] };
            }
            if (!parsed.tables.monitoria_estudantes) {
                parsed.tables.monitoria_estudantes = { columns: {}, foreign_keys: [], data: [] };
            }
            if (!parsed.tables.agenda_monitor) {
                parsed.tables.agenda_monitor = { columns: {}, data: [] };
            }
            if (!parsed.tables.atendimentos) {
                parsed.tables.atendimentos = { columns: {}, data: [] };
            }
            if (!parsed.tables.notificacoes) {
                parsed.tables.notificacoes = { columns: {}, data: [] };
            }
        }
        return parsed;
    } catch (err) {
        throw new Error(`Erro ao ler/parsear ${DB_PATH}: ${err.message}`);
    }
}

/**
 * Escreve diretamente no disco de forma atômica (função interna, sem lock redundante)
 */
async function writeDataDirectly(data) {
    ensureDbExists();
    const tempPath = path.join(DATA_DIR, `.aprova_plus_db_${Date.now()}_${Math.random().toString(36).substring(2)}.tmp`);
    const jsonContent = JSON.stringify(data, null, 4);

    await fs.promises.writeFile(tempPath, jsonContent, 'utf-8');

    // Retry para renomeação atômica (prevenção contra eventuais travas no Windows)
    let renomeado = false;
    let tentativas = 5;
    while (!renomeado && tentativas > 0) {
        try {
            await fs.promises.rename(tempPath, DB_PATH);
            renomeado = true;
        } catch (renameErr) {
            tentativas--;
            if (tentativas === 0) {
                await fs.promises.copyFile(tempPath, DB_PATH);
                try { await fs.promises.unlink(tempPath); } catch (_) {}
                renomeado = true;
            } else {
                await new Promise(resolve => setTimeout(resolve, 25));
            }
        }
    }

}

/**
 * Grava os dados serializando via mutex
 */
async function writeData(data) {
    return serializeWrite(async () => {
        await writeDataDirectly(data);
    });
}

/**
 * Gera o próximo ID simulando AUTO_INCREMENT
 */
function getNextId(items) {
    if (!Array.isArray(items) || items.length === 0) {
        return 1;
    }
    const maxId = items.reduce((max, item) => {
        const num = Number(item.id);
        return !isNaN(num) && num > max ? num : max;
    }, 0);
    return maxId + 1;
}

/**
 * Valida integridade referencial antes de inserções/atualizações
 */
function validateForeignKeys(tableName, record, db) {
    const tables = db.tables || {};

    if (tableName === 'questoes') {
        if (record.assunto_id !== undefined && record.assunto_id !== null) {
            const assuntos = tables.assuntos?.data || [];
            const existe = assuntos.some(a => Number(a.id) === Number(record.assunto_id));
            if (!existe) {
                throw new Error(`Integridade referencial violada: assunto_id ${record.assunto_id} não existe em assuntos.`);
            }
        }
    }

    if (tableName === 'respostas') {
        if (record.usuario_id !== undefined && record.usuario_id !== null) {
            const usuarios = tables.usuarios?.data || [];
            const existeUsuario = usuarios.some(u => Number(u.id) === Number(record.usuario_id));
            if (!existeUsuario) {
                throw new Error(`Integridade referencial violada: usuario_id ${record.usuario_id} não existe em usuarios.`);
            }
        }
        if (record.questao_id !== undefined && record.questao_id !== null) {
            const questoes = tables.questoes?.data || [];
            const existeQuestao = questoes.some(q => Number(q.id) === Number(record.questao_id));
            if (!existeQuestao) {
                throw new Error(`Integridade referencial violada: questao_id ${record.questao_id} não existe em questoes.`);
            }
        }
    }

    if (tableName === 'metas') {
        if (record.usuario_id !== undefined && record.usuario_id !== null) {
            const usuarios = tables.usuarios?.data || [];
            const existeUsuario = usuarios.some(u => Number(u.id) === Number(record.usuario_id));
            if (!existeUsuario) {
                throw new Error(`Integridade referencial violada: usuario_id ${record.usuario_id} não existe em usuarios.`);
            }
        }
        if (record.disciplina_id !== undefined && record.disciplina_id !== null) {
            const disciplinas = tables.disciplinas?.data || [];
            const existeDisciplina = disciplinas.some(d => Number(d.id) === Number(record.disciplina_id));
            if (!existeDisciplina) {
                throw new Error(`Integridade referencial violada: disciplina_id ${record.disciplina_id} não existe em disciplinas.`);
            }
        }
    }

    if (tableName === 'assuntos') {
        if (record.disciplina_id !== undefined && record.disciplina_id !== null) {
            const disciplinas = tables.disciplinas?.data || [];
            const existeDisciplina = disciplinas.some(d => Number(d.id) === Number(record.disciplina_id));
            if (!existeDisciplina) {
                throw new Error(`Integridade referencial violada: disciplina_id ${record.disciplina_id} não existe em disciplinas.`);
            }
        }
    }
}

/**
 * Obtém todos os registros de uma tabela
 */
async function getTable(tableName) {
    const db = await readData();
    return (db.tables && db.tables[tableName] && db.tables[tableName].data) ? [...db.tables[tableName].data] : [];
}

/**
 * Insere um registro com ID gerado automaticamente
 */
async function insert(tableName, record) {
    return serializeWrite(async () => {
        const db = await readData();
        if (!db.tables[tableName]) {
            db.tables[tableName] = { columns: {}, data: [] };
        }
        if (!Array.isArray(db.tables[tableName].data)) {
            db.tables[tableName].data = [];
        }

        const dataArray = db.tables[tableName].data;
        const newRecord = { ...record };

        if (newRecord.id === undefined || newRecord.id === null) {
            newRecord.id = getNextId(dataArray);
        } else {
            newRecord.id = Number(newRecord.id);
        }

        // Validação de relacionamentos
        validateForeignKeys(tableName, newRecord, db);

        dataArray.push(newRecord);
        await writeDataDirectly(db);

        return {
            insertId: newRecord.id,
            record: newRecord
        };
    });
}

/**
 * Insere múltiplos registros em lote de forma atômica
 */
async function insertMany(tableName, records) {
    return serializeWrite(async () => {
        const db = await readData();
        if (!db.tables[tableName]) {
            db.tables[tableName] = { columns: {}, data: [] };
        }
        if (!Array.isArray(db.tables[tableName].data)) {
            db.tables[tableName].data = [];
        }

        const dataArray = db.tables[tableName].data;
        const inserted = [];

        for (const item of records) {
            const newRecord = { ...item };
            if (newRecord.id === undefined || newRecord.id === null) {
                newRecord.id = getNextId([...dataArray, ...inserted]);
            } else {
                newRecord.id = Number(newRecord.id);
            }
            validateForeignKeys(tableName, newRecord, db);
            inserted.push(newRecord);
        }

        dataArray.push(...inserted);
        await writeDataDirectly(db);

        return inserted;
    });
}

/**
 * Remove registros que atendam a uma condição
 */
async function deleteWhere(tableName, predicate) {
    return serializeWrite(async () => {
        const db = await readData();
        if (!db.tables[tableName] || !Array.isArray(db.tables[tableName].data)) {
            return { affectedRows: 0 };
        }

        const initialLength = db.tables[tableName].data.length;
        db.tables[tableName].data = db.tables[tableName].data.filter(item => !predicate(item));
        const removedCount = initialLength - db.tables[tableName].data.length;

        if (removedCount > 0) {
            await writeDataDirectly(db);
        }

        return { affectedRows: removedCount };
    });
}

/**
 * Atualiza registros que atendam a uma condição
 */
async function updateWhere(tableName, predicate, updater) {
    return serializeWrite(async () => {
        const db = await readData();
        if (!db.tables[tableName] || !Array.isArray(db.tables[tableName].data)) {
            return { affectedRows: 0 };
        }

        let updatedCount = 0;
        for (let i = 0; i < db.tables[tableName].data.length; i++) {
            if (predicate(db.tables[tableName].data[i])) {
                const updatedItem = updater(db.tables[tableName].data[i]);
                validateForeignKeys(tableName, updatedItem, db);
                db.tables[tableName].data[i] = updatedItem;
                updatedCount++;
            }
        }

        if (updatedCount > 0) {
            await writeDataDirectly(db);
        }

        return { affectedRows: updatedCount };
    });
}

/**
 * Executa uma transação customizada com trava de escrita
 */
async function transaction(callback) {
    return serializeWrite(async () => {
        const db = await readData();
        const result = await callback(db);
        await writeDataDirectly(db);
        return result;
    });
}

module.exports = {
    DB_PATH,
    readData,
    writeData,
    getTable,
    insert,
    insertMany,
    deleteWhere,
    updateWhere,
    transaction,
    getNextId
};