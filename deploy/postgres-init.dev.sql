-- Só no Docker local: banco separado para `npm run test:api:docker`, que apaga as tabelas a cada teste.
create database sqe_test owner sqe;
