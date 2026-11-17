<?php
require_once '../../includes/auth_check.php';
require_once '../../config/db.php';
require_once '../../includes/db.php';

header('Content-Type: application/json; charset=utf-8');
$pdo = get_pdo_connection();
$statement = $pdo->prepare(
    'SELECT COUNT(*) FROM iskolend_borrow b WHERE ' . iskolend_overdue_sql('b')
);
$statement->execute();
echo json_encode(['count' => (int)$statement->fetchColumn()]);
