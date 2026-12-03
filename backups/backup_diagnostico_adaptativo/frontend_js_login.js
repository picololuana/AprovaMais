const loginForm = document.getElementById('loginForm');
const mensagem = document.getElementById('mensagem');

loginForm.addEventListener('submit', async function (evento) {

    evento.preventDefault();

    const email = document.getElementById('email').value.trim();
    const senha = document.getElementById('senha').value;

    mensagem.textContent = 'Entrando...';

    try {

        const resposta = await fetch('http://localhost:3000/api/usuarios/login', {
            method: 'POST',

            headers: {
                'Content-Type': 'application/json'
            },

            body: JSON.stringify({
                email: email,
                senha: senha
            })
        });

        const dados = await resposta.json();

        console.log('Resposta da API:', dados);

        if (!resposta.ok) {
            mensagem.textContent = dados.mensagem;
            return;
        }

        // Salvar usuário logado
        localStorage.setItem(
            'usuario',
            JSON.stringify(dados.usuario)
        );

        mensagem.textContent = 'Login realizado com sucesso!';

        // Ir para o dashboard
        setTimeout(() => {
            window.location.href = 'dashboard.html';
        }, 1000);

    } catch (erro) {

        console.error('ERRO:', erro);

        mensagem.textContent =
            'Erro ao conectar com o servidor.';
    }
});