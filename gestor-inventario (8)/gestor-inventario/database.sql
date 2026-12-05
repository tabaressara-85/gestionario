-- Gestor de inventario de maquillaje · MySQL/MariaDB (XAMPP). Importar desde phpMyAdmin.
CREATE DATABASE IF NOT EXISTS gestor_inventario CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE gestor_inventario;

DROP VIEW IF EXISTS v_recomendaciones;
DROP VIEW IF EXISTS v_inventario;
DROP TABLE IF EXISTS movimientos;
DROP TABLE IF EXISTS productos;
DROP TABLE IF EXISTS proveedores;
DROP TABLE IF EXISTS categorias;
DROP TABLE IF EXISTS usuarios;

-- El primer usuario (admin / admin123) lo crea api.php la primera vez que alguien inicia sesión.
CREATE TABLE usuarios (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  nombre VARCHAR(60) NOT NULL,
  usuario VARCHAR(30) NOT NULL UNIQUE,
  clave_hash VARCHAR(255) NOT NULL,
  rol ENUM('admin','empleado') NOT NULL DEFAULT 'empleado',
  activo TINYINT(1) NOT NULL DEFAULT 1,
  creado_en TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;

CREATE TABLE categorias (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  nombre VARCHAR(30) NOT NULL UNIQUE
) ENGINE=InnoDB;

CREATE TABLE proveedores (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  nombre VARCHAR(80) NOT NULL UNIQUE,
  telefono VARCHAR(30) NULL,
  email VARCHAR(120) NULL,
  dias_reposicion SMALLINT UNSIGNED NOT NULL DEFAULT 7 COMMENT 'Días que tarda en llegar un pedido'
) ENGINE=InnoDB;

-- talla = tamaño o presentación (30 ml, 3,5 g); color = tono (Rojo, Nude, Coral...). Se conservan los nombres de columna.
-- activo = 0 significa "quitado del inventario": se conserva para no perder el historial.
CREATE TABLE productos (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  nombre VARCHAR(80) NOT NULL,
  sku VARCHAR(30) NULL UNIQUE,
  categoria_id INT UNSIGNED NULL,
  proveedor_id INT UNSIGNED NULL,
  talla VARCHAR(10) NULL,
  color VARCHAR(30) NULL,
  stock INT UNSIGNED NOT NULL DEFAULT 0,
  stock_minimo INT UNSIGNED NOT NULL DEFAULT 5,
  precio DECIMAL(12,2) NOT NULL DEFAULT 0,
  activo TINYINT(1) NOT NULL DEFAULT 1,
  creado_en TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (categoria_id) REFERENCES categorias(id) ON DELETE SET NULL,
  FOREIGN KEY (proveedor_id) REFERENCES proveedores(id) ON DELETE SET NULL,
  INDEX idx_nombre (nombre)
) ENGINE=InnoDB;

-- entrada/salida: cantidad positiva. ajuste: diferencia con signo. usuario_id: quién lo hizo (NULL = sistema).
CREATE TABLE movimientos (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  producto_id INT UNSIGNED NOT NULL,
  usuario_id INT UNSIGNED NULL,
  tipo ENUM('entrada','salida','ajuste') NOT NULL,
  cantidad INT NOT NULL,
  nota VARCHAR(120) NULL,
  creado_en TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (producto_id) REFERENCES productos(id) ON DELETE CASCADE,
  FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE SET NULL,
  INDEX idx_prod_fecha (producto_id, tipo, creado_en)
) ENGINE=InnoDB;

-- Inventario con consumo de los últimos 30 días y recomendación de pedido.
-- Pedir cuando: stock <= mínimo, o el stock dura menos que (reposición + 7 días).
-- Objetivo: cubrir (reposición + 14 días) de consumo + mínimo, y nunca menos del doble del mínimo.
CREATE VIEW v_inventario AS
SELECT p.id, p.nombre, p.sku, p.talla, p.color, c.nombre AS categoria, pr.nombre AS proveedor,
  COALESCE(pr.dias_reposicion,7) AS dias_reposicion,
  p.stock, p.stock_minimo, p.precio,
  ROUND(COALESCE(m.salidas,0)/30,2) AS consumo_diario,
  CASE WHEN COALESCE(m.salidas,0)=0 THEN NULL ELSE FLOOR(p.stock/(m.salidas/30)) END AS dias_restantes,
  CASE WHEN p.stock <= p.stock_minimo
        OR (COALESCE(m.salidas,0)>0 AND p.stock/(m.salidas/30) <= COALESCE(pr.dias_reposicion,7)+7)
       THEN GREATEST(0, GREATEST(p.stock_minimo*2,
            CEIL(COALESCE(m.salidas,0)/30*(COALESCE(pr.dias_reposicion,7)+14)) + p.stock_minimo) - p.stock)
       ELSE 0 END AS cantidad_sugerida
FROM productos p
LEFT JOIN categorias c ON c.id = p.categoria_id
LEFT JOIN proveedores pr ON pr.id = p.proveedor_id
LEFT JOIN (SELECT producto_id, SUM(cantidad) AS salidas FROM movimientos
           WHERE tipo='salida' AND creado_en >= NOW() - INTERVAL 30 DAY GROUP BY producto_id) m
       ON m.producto_id = p.id
WHERE p.activo = 1;

CREATE VIEW v_recomendaciones AS
SELECT * FROM v_inventario WHERE cantidad_sugerida > 0 ORDER BY dias_restantes IS NULL, dias_restantes;

-- Datos de ejemplo (maquillaje)
INSERT INTO categorias (nombre) VALUES ('Labiales'),('Rostro'),('Ojos'),('Uñas'),('Cuidado de piel'),('Brochas y accesorios');
INSERT INTO proveedores (nombre, dias_reposicion) VALUES ('Distribuidora Belleza Paisa',5),('Cosméticos Importados SAS',14);
INSERT INTO productos (nombre, sku, categoria_id, proveedor_id, talla, color, stock, stock_minimo, precio) VALUES
('Labial mate larga duración','LAB-101',1,1,'3,5 g','Rojo',14,6,38000),
('Labial cremoso','LAB-118',1,1,'3,5 g','Rosado',3,6,35000),
('Base líquida 24 h','BAS-210',2,2,'30 ml','Beige',5,4,89000),
('Rubor en polvo','RUB-045',2,1,'6 g','Coral',20,5,42000),
('Máscara de pestañas','MAS-033',3,2,'10 ml','Negro',0,5,56000),
('Paleta de sombras nude','SOM-090',3,2,'12 g','Nude',9,3,119000),
('Esmalte en gel','ESM-014',4,1,'12 ml','Vinotinto',30,10,18000),
('Crema hidratante facial','CUI-007',5,2,'50 ml','Blanco',7,4,74000),
('Gloss labial','GLO-052',1,1,'8 ml','Fucsia',11,5,29000),
('Delineador líquido','DEL-021',3,2,'3 ml','Negro',4,5,33000),
('Iluminador en polvo','ILU-016',2,2,'8 g','Dorado',16,4,64000),
('Brocha para base','BRO-004',6,1,'Única',NULL,12,4,27000);
INSERT INTO movimientos (producto_id, tipo, cantidad, nota, creado_en) VALUES
(1,'salida',5,'Venta',NOW()-INTERVAL 22 DAY),(1,'salida',4,'Venta',NOW()-INTERVAL 9 DAY),
(2,'salida',6,'Venta',NOW()-INTERVAL 25 DAY),(2,'salida',5,'Venta',NOW()-INTERVAL 14 DAY),(2,'salida',4,'Venta',NOW()-INTERVAL 5 DAY),
(3,'salida',4,'Venta',NOW()-INTERVAL 20 DAY),(3,'salida',3,'Venta',NOW()-INTERVAL 8 DAY),
(5,'salida',5,'Venta',NOW()-INTERVAL 21 DAY),(5,'salida',4,'Venta',NOW()-INTERVAL 10 DAY),(5,'salida',3,'Venta',NOW()-INTERVAL 2 DAY),
(6,'salida',2,'Venta',NOW()-INTERVAL 18 DAY),(6,'salida',1,'Venta',NOW()-INTERVAL 6 DAY),
(10,'salida',3,'Venta',NOW()-INTERVAL 12 DAY),(10,'salida',2,'Venta',NOW()-INTERVAL 3 DAY),
(9,'entrada',12,'Compra a proveedor',NOW()-INTERVAL 7 DAY),(8,'salida',3,'Venta',NOW()-INTERVAL 15 DAY);
