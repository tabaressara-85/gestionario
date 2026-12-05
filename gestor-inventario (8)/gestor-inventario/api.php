<?php
// API del gestor de inventario de maquillaje. Ajusta estos datos si cambiaste la configuración de XAMPP.
const DB_HOST = 'localhost', DB_NAME = 'gestor_inventario', DB_USER = 'root', DB_PASS = '';

session_set_cookie_params(['httponly' => true, 'samesite' => 'Lax']);
session_start();
header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
function out($d, $c = 200) { http_response_code($c); echo json_encode($d, JSON_UNESCAPED_UNICODE); exit; }

try {
  $db = new PDO('mysql:host=' . DB_HOST . ';dbname=' . DB_NAME . ';charset=utf8mb4', DB_USER, DB_PASS,
    [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC]);
} catch (Throwable $e) {
  out(['error' => 'No se pudo conectar con la base de datos. Revisa que MySQL esté encendido y que hayas importado database.sql.'], 500);
}

$a = $_GET['a'] ?? 'list';
$post = $_SERVER['REQUEST_METHOD'] === 'POST';
$in = json_decode(file_get_contents('php://input'), true) ?: [];

function idOf($db, $tabla, $nombre) {            // $tabla es siempre una constante interna
  $nombre = trim($nombre ?? ''); if ($nombre === '') return null;
  $s = $db->prepare("SELECT id FROM $tabla WHERE nombre = ?"); $s->execute([$nombre]);
  if ($id = $s->fetchColumn()) return (int)$id;
  $db->prepare("INSERT INTO $tabla (nombre) VALUES (?)")->execute([$nombre]);
  return (int)$db->lastInsertId();
}
function needAdmin($u) { if ($u['role'] !== 'admin') out(['error' => 'Solo un administrador puede hacer esto.'], 403); }

try {
  /* ---------- Sesión ---------- */
  if ($a === 'login') {
    if (!$post) out(['error' => 'Método no permitido'], 405);
    if (!(int)$db->query('SELECT COUNT(*) FROM usuarios')->fetchColumn())   // primer arranque: crea el administrador
      $db->prepare("INSERT INTO usuarios (nombre, usuario, clave_hash, rol) VALUES ('Administrador','admin',?,'admin')")
         ->execute([password_hash('admin123', PASSWORD_DEFAULT)]);
    $s = $db->prepare('SELECT id, nombre, usuario, rol, clave_hash FROM usuarios WHERE usuario = ? AND activo = 1');
    $s->execute([trim($in['usuario'] ?? '')]); $r = $s->fetch();
    if (!$r || !password_verify((string)($in['clave'] ?? ''), $r['clave_hash'])) { usleep(500000); out(['error' => 'Usuario o contraseña incorrectos.'], 401); }
    session_regenerate_id(true); $_SESSION['uid'] = (int)$r['id'];
    out(['id' => (int)$r['id'], 'name' => $r['nombre'], 'user' => $r['usuario'], 'role' => $r['rol']]);
  }
  if ($a === 'logout') { $_SESSION = []; session_destroy(); out(['ok' => true]); }

  $u = null;
  if (!empty($_SESSION['uid'])) {
    $s = $db->prepare('SELECT id, nombre AS name, usuario AS user, rol AS role FROM usuarios WHERE id = ? AND activo = 1');
    $s->execute([$_SESSION['uid']]); $u = $s->fetch() ?: null;
  }
  if (!$u) out(['error' => 'Inicia sesión para continuar.'], 401);
  $u['id'] = (int)$u['id'];
  if ($a === 'me') out($u);

  /* ---------- Lecturas ---------- */
  if ($a === 'list') {
    $rows = $db->query("SELECT id, nombre AS name, COALESCE(sku,'') AS sku, COALESCE(categoria,'General') AS cat,
      COALESCE(proveedor,'') AS supplier, COALESCE(talla,'') AS size, COALESCE(color,'') AS color, stock AS qty, stock_minimo AS min, precio AS price,
      consumo_diario AS daily, dias_restantes AS days_left, cantidad_sugerida AS suggest
      FROM v_inventario ORDER BY nombre")->fetchAll();
    foreach ($rows as &$r) {
      foreach (['id','qty','min','suggest'] as $k) $r[$k] = (int)$r[$k];
      $r['price'] = (float)$r['price']; $r['daily'] = (float)$r['daily'];
      $r['days_left'] = $r['days_left'] === null ? null : (int)$r['days_left'];
    }
    out($rows);
  }

  if ($a === 'history') {                          // últimos 150 movimientos, con quién los hizo
    $t = $_GET['t'] ?? ''; $f = in_array($t, ['entrada','salida','ajuste'], true);
    $s = $db->prepare("SELECT m.id, m.tipo AS type, m.cantidad AS qty, COALESCE(m.nota,'') AS note, m.creado_en AS date,
      p.nombre AS product, COALESCE(us.nombre,'Sistema') AS user
      FROM movimientos m JOIN productos p ON p.id = m.producto_id LEFT JOIN usuarios us ON us.id = m.usuario_id
      " . ($f ? 'WHERE m.tipo = ?' : '') . " ORDER BY m.id DESC LIMIT 150");
    $s->execute($f ? [$t] : []);
    $rows = $s->fetchAll(); foreach ($rows as &$r) { $r['id'] = (int)$r['id']; $r['qty'] = (int)$r['qty']; }
    out($rows);
  }

  if ($a === 'users') {
    needAdmin($u);
    $rows = $db->query("SELECT id, nombre AS name, usuario AS user, rol AS role, activo AS active FROM usuarios ORDER BY activo DESC, nombre")->fetchAll();
    foreach ($rows as &$r) { $r['id'] = (int)$r['id']; $r['active'] = (bool)$r['active']; }
    out($rows);
  }

  if (!$post) out(['error' => 'Método no permitido'], 405);

  /* ---------- Escrituras ---------- */
  if ($a === 'save') {
    $n = trim($in['name'] ?? ''); if ($n === '') out(['error' => 'El nombre es obligatorio'], 422);
    $sku = trim($in['sku'] ?? '') ?: null;
    $talla = trim($in['size'] ?? '') ?: null; $color = trim($in['color'] ?? '') ?: null;
    $qty = max(0, (int)($in['qty'] ?? 0)); $min = max(0, (int)($in['min'] ?? 0)); $price = max(0, (float)($in['price'] ?? 0));
    $db->beginTransaction();
    $cat = idOf($db, 'categorias', ($in['cat'] ?? '') ?: 'General');
    $prov = idOf($db, 'proveedores', $in['supplier'] ?? '');
    if (!empty($in['id'])) {
      $id = (int)$in['id'];
      $old = $db->prepare('SELECT stock FROM productos WHERE id = ? AND activo = 1 FOR UPDATE'); $old->execute([$id]);
      $prev = $old->fetchColumn(); if ($prev === false) { $db->rollBack(); out(['error' => 'Producto no encontrado'], 404); }
      $db->prepare('UPDATE productos SET nombre=?, sku=?, categoria_id=?, proveedor_id=?, talla=?, color=?, stock=?, stock_minimo=?, precio=? WHERE id=?')
         ->execute([$n, $sku, $cat, $prov, $talla, $color, $qty, $min, $price, $id]);
      if ((int)$prev !== $qty)
        $db->prepare("INSERT INTO movimientos (producto_id, usuario_id, tipo, cantidad, nota) VALUES (?, ?, 'ajuste', ?, ?)")
           ->execute([$id, $u['id'], $qty - (int)$prev, "Ajuste manual de $prev a $qty"]);
    } else {
      $db->prepare('INSERT INTO productos (nombre, sku, categoria_id, proveedor_id, talla, color, stock, stock_minimo, precio) VALUES (?,?,?,?,?,?,?,?,?)')
         ->execute([$n, $sku, $cat, $prov, $talla, $color, $qty, $min, $price]);
      $id = (int)$db->lastInsertId();
      if ($qty > 0) $db->prepare("INSERT INTO movimientos (producto_id, usuario_id, tipo, cantidad, nota) VALUES (?, ?, 'entrada', ?, 'Stock inicial')")->execute([$id, $u['id'], $qty]);
    }
    $db->commit(); out(['ok' => true, 'id' => $id]);
  }

  if ($a === 'move') {
    $id = (int)($in['id'] ?? 0); $t = $in['tipo'] ?? ''; $q = (int)($in['cantidad'] ?? 1);
    $nota = mb_substr(trim($in['nota'] ?? ''), 0, 120) ?: null;
    if (!in_array($t, ['entrada', 'salida'], true) || $q < 1) out(['error' => 'Movimiento no válido'], 422);
    $db->beginTransaction();
    $s = $db->prepare('SELECT stock FROM productos WHERE id = ? AND activo = 1 FOR UPDATE'); $s->execute([$id]);
    $stock = $s->fetchColumn(); if ($stock === false) { $db->rollBack(); out(['error' => 'Producto no encontrado'], 404); }
    if ($t === 'salida' && (int)$stock < $q) { $db->rollBack(); out(['error' => 'No hay suficiente stock para esa salida'], 409); }
    $db->prepare('UPDATE productos SET stock = stock ' . ($t === 'entrada' ? '+' : '-') . ' ? WHERE id = ?')->execute([$q, $id]);
    $db->prepare('INSERT INTO movimientos (producto_id, usuario_id, tipo, cantidad, nota) VALUES (?,?,?,?,?)')->execute([$id, $u['id'], $t, $q, $nota]);
    $db->commit(); out(['ok' => true]);
  }

  if ($a === 'delete') {                           // solo admin; se oculta, el historial se conserva
    needAdmin($u);
    $db->prepare('UPDATE productos SET activo = 0, sku = NULL WHERE id = ?')->execute([(int)($in['id'] ?? 0)]);
    out(['ok' => true]);
  }

  if ($a === 'password') {
    $s = $db->prepare('SELECT clave_hash FROM usuarios WHERE id = ?'); $s->execute([$u['id']]);
    if (!password_verify((string)($in['actual'] ?? ''), (string)$s->fetchColumn())) out(['error' => 'La contraseña actual no es correcta.'], 422);
    $new = (string)($in['nueva'] ?? ''); if (mb_strlen($new) < 6) out(['error' => 'La nueva contraseña debe tener al menos 6 caracteres.'], 422);
    $db->prepare('UPDATE usuarios SET clave_hash = ? WHERE id = ?')->execute([password_hash($new, PASSWORD_DEFAULT), $u['id']]);
    out(['ok' => true]);
  }

  if ($a === 'user_save') {
    needAdmin($u);
    $id = (int)($in['id'] ?? 0); $name = trim($in['name'] ?? ''); $user = trim($in['user'] ?? '');
    $role = ($in['role'] ?? '') === 'admin' ? 'admin' : 'empleado'; $active = empty($in['active']) ? 0 : 1; $pass = (string)($in['password'] ?? '');
    if ($name === '' || mb_strlen($name) > 60) out(['error' => 'Escribe el nombre (máximo 60 letras).'], 422);
    if (!preg_match('/^[A-Za-z0-9._-]{3,30}$/', $user)) out(['error' => 'El usuario debe tener de 3 a 30 caracteres: letras, números, punto, guion o guion bajo.'], 422);
    if ($pass !== '' && mb_strlen($pass) < 6) out(['error' => 'La contraseña debe tener al menos 6 caracteres.'], 422);
    if (!$id && $pass === '') out(['error' => 'Escribe una contraseña para el usuario nuevo.'], 422);
    if ($id === $u['id'] && ($role !== 'admin' || !$active)) out(['error' => 'No puedes quitarte tu propio acceso de administrador.'], 422);
    if ($id) {
      $db->prepare('UPDATE usuarios SET nombre=?, usuario=?, rol=?, activo=? WHERE id=?')->execute([$name, $user, $role, $active, $id]);
      if ($pass !== '') $db->prepare('UPDATE usuarios SET clave_hash=? WHERE id=?')->execute([password_hash($pass, PASSWORD_DEFAULT), $id]);
    } else {
      $db->prepare('INSERT INTO usuarios (nombre, usuario, clave_hash, rol, activo) VALUES (?,?,?,?,?)')
         ->execute([$name, $user, password_hash($pass, PASSWORD_DEFAULT), $role, $active]);
      $id = (int)$db->lastInsertId();
    }
    out(['ok' => true, 'id' => $id]);
  }

  out(['error' => 'Acción desconocida'], 400);
} catch (PDOException $e) {
  if ($db->inTransaction()) $db->rollBack();
  if ($e->getCode() === '23000') out(['error' => $a === 'user_save' ? 'Ya existe un usuario con ese nombre de usuario' : 'Ya existe un producto con ese SKU'], 409);
  out(['error' => 'Error en la base de datos. ¿Importaste la última versión de database.sql?'], 500);
}
