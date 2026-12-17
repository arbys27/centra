<?php
// Expects $page_title and $base (relative path prefix to root) to be set by the including page.
require_once __DIR__ . '/db.php';
if (!isset($base)) $base = '';
if (!isset($page_title)) $page_title = '14th Central Student Council';
$iskolend_overdue_count = 0;
if (function_exists('get_pdo_connection') && function_exists('iskolend_overdue_sql')) {
    $overdue_query = get_pdo_connection()->prepare(
        'SELECT COUNT(*) FROM iskolend_borrow b WHERE ' . iskolend_overdue_sql('b')
    );
    $overdue_query->execute();
    $iskolend_overdue_count = (int)$overdue_query->fetchColumn();
}
?>
<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="csc-base" content="<?php echo htmlspecialchars($base, ENT_QUOTES, 'UTF-8'); ?>">
<title><?php echo htmlspecialchars($page_title); ?> | 14th Central Student Council - PUP Binan Campus</title>
<link rel="stylesheet" href="<?php echo $base; ?>assets/vendor/bootstrap/bootstrap.min.css">
<link rel="stylesheet" href="<?php echo $base; ?>assets/vendor/fonts/manrope.css">
<link rel="stylesheet" href="<?php echo $base; ?>assets/css/style.css">
<link rel="stylesheet" href="<?php echo $base; ?>assets/css/notifications.css">
<link rel="icon" type="image/x-icon" href="<?php echo $base; ?>assets/img/favicon.ico?v=2">
<link rel="icon" type="image/png" sizes="32x32" href="<?php echo $base; ?>assets/img/favicon-32x32.png?v=2">
<link rel="icon" type="image/png" sizes="16x16" href="<?php echo $base; ?>assets/img/favicon-16x16.png?v=2">
<link rel="apple-touch-icon" href="<?php echo $base; ?>assets/img/apple-touch-icon.png?v=2">
</head>
<body class="<?php echo $page_title === 'Dashboard' ? 'dashboard-page' : ''; ?>">
<div class="layout">
<aside class="sidebar">
    <div class="brand">
        <img class="brand-logo" src="<?php echo $base; ?>assets/img/csc-logo-300.png" alt="14th Central Student Council seal">
        <div class="brand-title">14th Central Student Council</div>
        <div class="brand-sub">PUP Binan Campus</div>
    </div>
    <?php if ($page_title !== 'Dashboard'): ?>
    <button class="sidebar-toggle" type="button" data-bs-toggle="collapse" data-bs-target="#mainNavigation" aria-controls="mainNavigation" aria-expanded="true">Menu</button>
    <?php endif; ?>
    <nav id="mainNavigation" class="collapse show">
        <a href="<?php echo $base; ?>dashboard.php" class="<?php echo ($page_title=='Dashboard')?'active':''; ?>">🏠 Dashboard</a>

        <div class="nav-section">Services</div>
        <a href="<?php echo $base; ?>modules/printan/scan.php" class="<?php echo ($page_title=='Printan ng Bayan')?'active':''; ?>">🖨️ Printan ng Bayan</a>
        <a id="iskolendNavLink" href="<?php echo $base; ?>modules/iskolend/borrow.php" class="<?php echo in_array($page_title, ['ISKOLEND', 'ISKOLEND Inventory', 'ISKOLEND Records'], true)?'active':''; ?>">📦 ISKOLEND<?php if ($iskolend_overdue_count > 0): ?> <span id="iskolendOverdueNavBadge" class="iskolend-overdue-nav-badge" aria-label="<?php echo $iskolend_overdue_count; ?> overdue item(s)"><?php echo $iskolend_overdue_count; ?></span><?php endif; ?></a>
        <a href="<?php echo $base; ?>modules/attendance/scan.php" class="<?php echo ($page_title=='Attendance')?'active':''; ?>">🕒 Officer Attendance</a>

        <div class="nav-section">Reports</div>
        <a href="<?php echo $base; ?>modules/analytics/dashboard.php" class="<?php echo ($page_title=='Analytics')?'active':''; ?>">📊 Analytics & Reports</a>

        <div class="nav-section">PIN Protected</div>
        <a href="<?php echo $base; ?>modules/officers/list.php" class="<?php echo ($page_title=='Officers')?'active':''; ?>">🔒 Officers</a>
        <a href="<?php echo $base; ?>modules/students/list.php" class="<?php echo ($page_title=='Students')?'active':''; ?>">🔒 Students</a>

        <div class="nav-section"></div>
        <a href="<?php echo $base; ?>logout.php" id="logoutLink">🚪 Logout</a>
    </nav>
</aside>
<script>
document.addEventListener('DOMContentLoaded', function () {
    var link = document.getElementById('iskolendNavLink');
    if (!link) return;
    function refreshIskolendOverdueBadge() {
        fetch(<?php echo json_encode($base . 'modules/iskolend/overdue_count.php', JSON_HEX_TAG | JSON_HEX_APOS | JSON_HEX_QUOT | JSON_HEX_AMP); ?>, {
            headers: { 'X-Requested-With': 'XMLHttpRequest' }
        })
            .then(function (response) {
                if (!response.ok) throw new Error('Overdue count request failed.');
                return response.json();
            })
            .then(function (payload) {
                var count = Number(payload.count) || 0;
                var badge = document.getElementById('iskolendOverdueNavBadge');
                if (!badge) {
                    badge = document.createElement('span');
                    badge.id = 'iskolendOverdueNavBadge';
                    badge.className = 'iskolend-overdue-nav-badge';
                    link.appendChild(document.createTextNode(' '));
                    link.appendChild(badge);
                }
                badge.textContent = String(count);
                badge.setAttribute('aria-label', count + ' overdue item(s)');
                badge.hidden = count === 0;
            })
            .catch(function (error) { console.error('Could not refresh the ISKOLEND overdue badge:', error); });
    }
    window.setInterval(refreshIskolendOverdueBadge, 15000);
});
</script>
<main class="content">
    <div class="topbar">
        <h1><?php echo htmlspecialchars($page_title); ?></h1>
        <div class="topbar-actions">
            <div class="user-chip">👤 <?php echo htmlspecialchars($_SESSION['full_name'] ?? 'Officer'); ?></div>
        </div>
    </div>
