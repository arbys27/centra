<?php
require_once '../../includes/auth_check.php';
require_once '../../config/db.php';
require_once '../../includes/db.php';

$is_ajax = strpos($_SERVER['HTTP_ACCEPT'] ?? '', 'application/json') !== false;
$respond = static function (string $message, bool $success, int $status = 422, array $extra = []) use ($is_ajax): void {
    if ($is_ajax) {
        http_response_code($status);
        header('Content-Type: application/json; charset=utf-8');
        echo json_encode($success
            ? ['success' => true, 'message' => $message] + $extra
            : ['error' => $message], JSON_UNESCAPED_UNICODE);
        exit;
    }
    $_SESSION['notification_flash'] = [
        'type' => $success ? 'success' : 'error',
        'title' => $success ? 'Borrow recorded' : 'Borrow failed',
        'detail' => $success && isset($extra['student_name'], $extra['item_name'], $extra['return_deadline_time'])
            ? $extra['student_name'] . ' · ' . $extra['item_name'] . ' · return today by ' .
                date('g:i A', strtotime($extra['return_deadline_time']))
            : $message,
    ];
    header('Location: borrow.php?' . ($success ? 'success=borrow' : 'error=' . urlencode($message)));
    exit;
};
if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') {
    $respond('Borrowing must be submitted using the form.', false, 405);
}
if (!isset($_SESSION['iskolend_csrf_token']) ||
    !hash_equals($_SESSION['iskolend_csrf_token'], (string)($_POST['csrf_token'] ?? ''))) {
    $respond('Your session has expired. Refresh the page and try again.', false, 403);
}

$raw_student_no = $_POST['student_no'] ?? '';
$student_no = is_string($raw_student_no) ? normalize_student_number($raw_student_no) : '';
$raw_item_id = $_POST['item_id'] ?? null;
$raw_quantity = $_POST['quantity'] ?? null;
$item_id = is_string($raw_item_id) ? filter_var($raw_item_id, FILTER_VALIDATE_INT) : false;
$quantity = is_string($raw_quantity) ? filter_var($raw_quantity, FILTER_VALIDATE_INT) : false;
if (!is_valid_student_number($student_no) || $item_id === false || $item_id === null || $item_id < 1 ||
    $quantity === false || $quantity === null || $quantity < 1) {
    $respond('Provide a valid student, item, and whole-number quantity of at least 1.', false);
}
$pdo = get_pdo_connection();
if (get_active_blacklist($pdo, $student_no) !== null) {
    $respond('This student is blacklisted and cannot borrow CSC items.', false, 403);
}

try {
    $pdo->beginTransaction();

    $student_query = $pdo->prepare('SELECT student_no, full_name, program, year_level, section FROM students WHERE student_no = ? FOR UPDATE');
    $student_query->execute([$student_no]);
    $student = $student_query->fetch();
    if ($student === false) {
        $pdo->rollBack();
        $respond('Student number not found. Please register the student first.', false, 404);
    }

    $blacklist = get_active_blacklist($pdo, $student_no);
    if ($blacklist !== null) {
        $pdo->rollBack();
        $respond('This student is blacklisted and cannot borrow CSC items.', false, 403);
    }

    $timezone = new DateTimeZone('Asia/Manila');
    $now = new DateTimeImmutable('now', $timezone);
    $deadline = get_iskolend_return_deadline($pdo);
    if ($now->format('H:i:s') > $deadline . ':00') {
        $pdo->rollBack();
        $respond('Borrowing is closed for today. The office closes at ' .
            date('g:i A', strtotime($deadline)), false, 422);
    }

    $item_query = $pdo->prepare(
        'SELECT id, item_name, available_qty FROM iskolend_items WHERE id = ? FOR UPDATE'
    );
    $item_query->execute([$item_id]);
    $item = $item_query->fetch();
    if ($item === false) {
        $pdo->rollBack();
        $respond('The selected item no longer exists.', false, 404);
    }

    $limit = get_iskolend_unit_limit($pdo);
    $count_query = $pdo->prepare(
        "SELECT COALESCE(SUM(COALESCE(quantity, qty_borrowed, 1)), 0)
         FROM iskolend_borrow
         WHERE student_no = ? AND status = 'Borrowed' AND date_returned IS NULL"
    );
    $count_query->execute([$student_no]);
    $borrowed_units = (int)$count_query->fetchColumn();
    if ($borrowed_units + $quantity > $limit) {
        $existing_query = $pdo->prepare(
            "SELECT item_name, date_borrowed, due_date
             FROM iskolend_borrow
             WHERE student_no = ? AND status = 'Borrowed' AND date_returned IS NULL
             ORDER BY date_borrowed ASC, id ASC LIMIT 1"
        );
        $existing_query->execute([$student_no]);
        $existing = $existing_query->fetch();
        $pdo->rollBack();
        if ($existing !== false) {
            $due_date = new DateTimeImmutable((string)$existing['due_date'], $timezone);
            $overdue = iskolend_is_overdue([
                'status' => 'Borrowed',
                'date_returned' => null,
                'due_date' => $existing['due_date'],
            ], $now, $deadline);
            if ($overdue) {
                $late_since = $due_date->format('Y-m-d') === $now->format('Y-m-d')
                    ? 'overdue since ' . date('g:i A', strtotime($deadline)) . ' today'
                    : 'overdue since ' . $due_date->format('M j');
                $details = $late_since;
            } else {
                $borrowed_date = new DateTimeImmutable((string)$existing['date_borrowed'], $timezone);
                $details = 'borrowed ' . $borrowed_date->format('M j') . ', due ' .
                    ($due_date->format('Y-m-d') === $now->format('Y-m-d')
                        ? 'today ' . date('g:i A', strtotime($deadline))
                        : $due_date->format('M j') . ' ' . date('g:i A', strtotime($deadline)));
            }
            $message = $student['full_name'] . ' still has ' . $existing['item_name'] . ' (' . $details .
                '). Return it before borrowing again.';
        } else {
            $message = 'Limit reached (' . $borrowed_units . ' of ' . $limit . '). Return an item before borrowing again.';
        }
        $respond($message, false, 422);
    }

    if ($quantity > (int)$item['available_qty']) {
        $pdo->rollBack();
        $respond('Only ' . max(0, (int)$item['available_qty']) . ' unit(s) are available for this item.', false, 422);
    }

    $due_date = $now->format('Y-m-d');
    $insert = $pdo->prepare(
        "INSERT INTO iskolend_borrow
            (student_no, full_name, program, year_level, section, item_id, item_name,
             qty_borrowed, quantity, due_date, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Borrowed')"
    );
    $insert->execute([
        $student['student_no'], $student['full_name'], $student['program'], $student['year_level'],
        $student['section'], $item_id, $item['item_name'], $quantity, $quantity, $due_date,
    ]);

    $stock_update = $pdo->prepare(
        'UPDATE iskolend_items SET available_qty = available_qty - ? WHERE id = ? AND available_qty >= ?'
    );
    $stock_update->execute([$quantity, $item_id, $quantity]);
    if ($stock_update->rowCount() !== 1) {
        throw new RuntimeException('Inventory changed while processing the borrowing.');
    }
    $pdo->commit();
    $respond('Borrow recorded: ' . $student['full_name'] . ' · ' . $item['item_name'] .
        ' · return today by ' . date('g:i A', strtotime($deadline)), true, 200, [
        'student_name' => $student['full_name'],
        'item_name' => $item['item_name'],
        'quantity' => $quantity,
        'due_date' => $due_date,
        'return_deadline_time' => $deadline,
        'borrowed_units' => $borrowed_units + $quantity,
        'limit' => $limit,
    ]);
} catch (Throwable $exception) {
    if ($pdo->inTransaction()) {
        $pdo->rollBack();
    }
    error_log('ISKOLEND borrow failed: ' . $exception->getMessage());
    $respond('Unable to save this borrowing right now.', false, 500);
}
