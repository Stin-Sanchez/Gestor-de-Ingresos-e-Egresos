-- ============================================================
-- Gestor Financiero Personal — Schema v10
-- Categorias por usuario. Cada usuario recibe su propia copia
-- del catalogo que hasta ahora era global, sus gastos pasan a
-- apuntar a esa copia y se agregan las categorias nuevas.
-- Aplicar sobre GestorIngresosDB (schema v9 ya debe existir)
-- ============================================================

USE GestorIngresosDB;

ALTER TABLE categorias_gasto ADD COLUMN usuario_id INT NULL;

-- Copia del catalogo global para cada usuario.
INSERT INTO categorias_gasto (nombre, usuario_id)
SELECT c.nombre, u.id FROM categorias_gasto c CROSS JOIN usuarios u WHERE c.usuario_id IS NULL;

-- Cada gasto apunta ahora a la copia de su dueño, con el mismo nombre.
UPDATE gastos g
JOIN periodos p ON p.id = g.periodo_id
JOIN categorias_gasto viejo ON viejo.id = g.categoria_id AND viejo.usuario_id IS NULL
JOIN categorias_gasto nuevo ON nuevo.usuario_id = p.usuario_id AND nuevo.nombre = viejo.nombre
SET g.categoria_id = nuevo.id;

DELETE FROM categorias_gasto WHERE usuario_id IS NULL;

ALTER TABLE categorias_gasto
    MODIFY COLUMN usuario_id INT NOT NULL,
    ADD CONSTRAINT fk_cat_usuario FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE CASCADE,
    ADD CONSTRAINT uq_cat_usuario_nombre UNIQUE (usuario_id, nombre);

-- Categorias nuevas (las mismas que CategoriaService.PorDefecto siembra a cada cuenta nueva).
INSERT IGNORE INTO categorias_gasto (nombre, usuario_id)
SELECT n.nombre, u.id FROM usuarios u CROSS JOIN (
    SELECT 'Recargas' AS nombre UNION ALL SELECT 'Hogar' UNION ALL SELECT 'Caprichos' UNION ALL SELECT 'Trabajo'
) n;
