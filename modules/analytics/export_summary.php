<?php
require_once '../../includes/auth_check.php';
require_once '../../config/db.php';
require_once '../../includes/db.php';

$overview = $conn->query(
    "SELECT
        (SELECT COUNT(*) FROM students) AS students,
        (SELECT COUNT(*) FROM officers) AS officers,
        (SELECT COUNT(*) FROM printan_records) AS printan_transactions,
        (SELECT COALESCE(SUM(num_pages), 0) FROM printan_records) AS printan_pages,
        (SELECT COALESCE(SUM(amount_paid), 0) FROM printan_records) AS printan_income,
        (SELECT COUNT(*) FROM iskolend_borrow) AS iskolend_transactions,
        (SELECT COUNT(*) FROM attendance_records) AS attendance_logs"
)->fetch_assoc();
$printan_month = $conn->query(
    "SELECT COUNT(*) AS transactions, COALESCE(SUM(num_pages), 0) AS pages,
            COALESCE(SUM(amount_paid), 0) AS income
     FROM printan_records
     WHERE date_time >= DATE_FORMAT(CURDATE(), '%Y-%m-01')
       AND date_time < DATE_ADD(DATE_FORMAT(CURDATE(), '%Y-%m-01'), INTERVAL 1 MONTH)"
)->fetch_assoc();
$printan_types = $conn->query(
    'SELECT COALESCE(SUM(is_colored = 1), 0) AS colored,
            COALESCE(SUM(is_colored = 0), 0) AS bw
     FROM printan_records'
)->fetch_assoc();
$borrow_status = $conn->query(
    "SELECT COALESCE(SUM(CASE WHEN status = 'Borrowed' AND date_returned IS NULL
             THEN COALESCE(quantity, qty_borrowed, 1) ELSE 0 END), 0) AS out_now,
            COALESCE(SUM(CASE WHEN status = 'Returned'
             THEN COALESCE(quantity, qty_borrowed, 1) ELSE 0 END), 0) AS returned,
            COALESCE(SUM(condition_on_return = 'Damaged'), 0) AS damaged,
            COALESCE(SUM(condition_on_return = 'Lost'), 0) AS lost
     FROM iskolend_borrow"
)->fetch_assoc();
$overdue_expression = iskolend_overdue_sql('b');
$overdue_units = (int)$conn->query(
    "SELECT COALESCE(SUM(COALESCE(b.quantity, b.qty_borrowed, 1)), 0)
     FROM iskolend_borrow b WHERE {$overdue_expression}"
)->fetch_row()[0];
$currently_borrowing = (int)$conn->query(
    "SELECT COUNT(DISTINCT student_no) FROM iskolend_borrow
     WHERE status = 'Borrowed' AND date_returned IS NULL"
)->fetch_row()[0];
$top_items = $conn->query(
    'SELECT item_name, SUM(COALESCE(quantity, qty_borrowed, 1)) AS quantity
     FROM iskolend_borrow GROUP BY item_name ORDER BY quantity DESC, item_name LIMIT 10'
);
$attend_summary = $conn->query(
    'SELECT full_name, COUNT(*) AS days_logged,
            COALESCE(SUM(CASE WHEN time_in IS NOT NULL AND time_out IS NOT NULL
                THEN TIMESTAMPDIFF(MINUTE, time_in, time_out) ELSE 0 END), 0) / 60 AS hours
     FROM attendance_records GROUP BY full_name ORDER BY hours DESC, full_name LIMIT 10'
);

$rows = [];
$add_rows = static function (string $section, array $entries) use (&$rows): void {
    foreach ($entries as $entry) {
        $rows[] = [$section, $entry[0], $entry[1]];
    }
};
$add_rows('Overview', [
    ['Registered Students', number_format((int)$overview['students'])],
    ['CSC Officers', number_format((int)$overview['officers'])],
    ['Printan Transactions', number_format((int)$overview['printan_transactions'])],
    ['ISKOLEND Transactions', number_format((int)$overview['iskolend_transactions'])],
    ['Officer Attendance Logs', number_format((int)$overview['attendance_logs'])],
]);
$add_rows('Printan ng Bayan', [
    ['Pages Printed', number_format((int)$overview['printan_pages'])],
    ['Income Collected', 'PHP ' . number_format((float)$overview['printan_income'], 2)],
    ['This Month Transactions', number_format((int)$printan_month['transactions'])],
    ['This Month Pages', number_format((int)$printan_month['pages'])],
    ['This Month Income', 'PHP ' . number_format((float)$printan_month['income'], 2)],
    ['Colored Transactions', number_format((int)$printan_types['colored'])],
    ['Black and White Transactions', number_format((int)$printan_types['bw'])],
]);
$add_rows('ISKOLEND', [
    ['Units Currently Borrowed', number_format((int)$borrow_status['out_now'])],
    ['Units Returned', number_format((int)$borrow_status['returned'])],
    ['Overdue Units', number_format($overdue_units)],
    ['Students Currently Borrowing', number_format($currently_borrowing)],
    ['Returned Damaged', number_format((int)$borrow_status['damaged'])],
    ['Reported Lost', number_format((int)$borrow_status['lost'])],
]);
while ($item = $top_items->fetch_assoc()) {
    $rows[] = ['ISKOLEND', 'Top Borrowed Item: ' . $item['item_name'], number_format((int)$item['quantity'])];
}
while ($officer = $attend_summary->fetch_assoc()) {
    $rows[] = [
        'Officer Attendance',
        $officer['full_name'] . ' — ' . number_format((int)$officer['days_logged']) . ' day(s)',
        number_format((float)$officer['hours'], 1) . ' hours',
    ];
}
?>
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="csc-base" content="../../">
  <title>CSC Accomplishment Full Report</title>
</head>
<body>
  <p id="exportStatus">Preparing the combined CSC report PDF…</p>
  <script src="../../assets/vendor/jspdf/jspdf.umd.min.js"></script>
  <script src="../../assets/vendor/jspdf/jspdf.plugin.autotable.min.js"></script>
  <script src="../../assets/js/pdf-export.js"></script>
  <script>
    window.addEventListener('load', function () {
      window.exportTablePdf({
        title: 'CSC Accomplishment Summary — Full Report',
        subtitle: '14th Central Student Council — PUP Biñan Campus · Generated <?php echo date('M d, Y g:i A'); ?>',
        columns: ['Section', 'Metric', 'Value'],
        rows: <?php echo json_encode($rows, JSON_HEX_TAG | JSON_HEX_APOS | JSON_HEX_QUOT | JSON_HEX_AMP | JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE); ?>,
        filename: 'csc-accomplishment-full-report.pdf',
        orientation: 'portrait'
      }).then(function () {
        document.getElementById('exportStatus').textContent = 'The combined CSC report PDF has been generated.';
      }).catch(function (error) {
        document.getElementById('exportStatus').textContent = 'PDF export failed: ' + error.message;
        console.error(error);
      });
    });
  </script>
</body>
</html>
