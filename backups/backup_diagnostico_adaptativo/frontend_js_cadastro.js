const cadastroForm = document.getElementById('cadastroForm');
const mensagem = document.getElementById('mensagem');

cadastroForm.addEventListener('submit', async function (evento) {

    evento.preventDefault();

    const nome = document.getElementById('nome').value.trim();
    const email = document.getElementById('email').value.trim();
    const senha = document.getElementById('senha').value;
    const confirmarSenha = document.getElementById('confirmarSenha').value;
    const objetivo = document.getElementById('objetivo').value;

    // Verificar se as senhas são iguais
    if (senha !== confirmarSenha) {

        mensagem.textContent = 'As senhas não coincidem.';
        return;
    }

    mensagem.textContent = 'Criando conta...';

    try {

        const resposta = await fetch(
            'http://localhost:3000/api/usuarios/cadastro',
            {
                method: 'POST',

                headers: {
                    'Content-Type': 'application/json'
                },

                body: JSON.stringify({
                    nome: nome,
                    email: email,
                    senha: senha,
                    objetivo: objetivo
                })
            }
        );

        const dados = await resposta.json();

        console.log('Resposta da API:', dados);

        if (!resposta.ok) {

            mensagem.textContent = dados.mensagem;
            return;
        }

        mensagem.textContent =
            'Conta criada com sucesso! Redirecionando...';

        // Ir para o login depois do cadastro
        setTimeout(function () {

            window.location.href = 'login.html';

        }, 1500);

    } catch (erro) {

        console.error('ERRO:', erro);

        mensagem.textContent =
            'Erro ao conectar com o servidor.';
    }
});