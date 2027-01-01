// ==========================================
// PHẦN 1: BIẾN TOÀN CỤC & TIỆN ÍCH CƠ BẢN
// ==========================================
window.db = null; window.session = null; window.serverOffset = 0; window.isDemoMode = false; window.currentChatRef = null; window.currentPrivateConvo = ""; window.currentStreakRef = null; window.isSpying = false; window.html5QrcodeScanner = null; window.currentUploadType = null; window.typingTimeout = null; window.IMGBB_API_KEY = null; window.currentVillage = 'hs';

// =========================================================
// CỔNG ẢNH AN TOÀN (Cloudflare Workers — MIỄN PHÍ)
// Không cần sửa code: sau khi deploy Worker, chỉ cần vào Firebase Console
// → Realtime Database → config → thêm ô:
//   image_gateway_url = "https://lop-hoc-image-gateway.<tên>.workers.dev"
// App tự đọc URL đó lúc chạy (có thể ghi đè bằng window.IMAGE_GATEWAY_URL nếu muốn).
// Mọi ảnh đều đi qua Worker: xác thực token -> AI trên máy chủ ->
// upload ImgBB (giấu key) -> ghi tin [IMG] bằng quyền Admin.
// Client KHÔNG đọc khoá ImgBB, KHÔNG ghi [IMG] trực tiếp vào Firebase.
// =========================================================
window.IMAGE_GATEWAY_URL = '';
window.getImageGatewayUrl = async () => {
    if (window.IMAGE_GATEWAY_URL) return String(window.IMAGE_GATEWAY_URL).replace(/\/$/, '');
    if (!window.db) return '';
    try {
        const snap = await window.db.ref('config/image_gateway_url').once('value');
        const v = snap && snap.val();
        if (typeof v === 'string' && /^https:\/\//i.test(v.trim())) {
            window.IMAGE_GATEWAY_URL = v.trim();
            return window.IMAGE_GATEWAY_URL.replace(/\/$/, '');
        }
    } catch (e) { console.warn('[cổng ảnh] chưa đọc được config/image_gateway_url:', e && e.message); }
    return '';
};

// =========================================================
// BẢO MẬT: KHÔNG NHÚNG KHOÁ API TRONG MÃ NGUỒN
// (giữ hàm cũ để tương thích; rules đã khoá config/imgbb_key `.read: false`)
// =========================================================
window.__imgbbKeyCache = null;
window.getImgbbKey = async () => {
    if (window.__imgbbKeyCache) return window.__imgbbKeyCache;
    if (!window.db || !window.session) return null;
    try {
        const snap = await window.db.ref('config/imgbb_key').once('value');
        const k = snap && snap.val();
        if (typeof k === 'string' && k.trim()) {
            window.__imgbbKeyCache = k.trim();
            return window.__imgbbKeyCache;
        }
    } catch (e) { console.warn('[Bảo mật] Không đọc được khoá tải ảnh:', e && e.message); }
    return null;
};
// Đăng xuất là quên sạch khoá trong bộ nhớ
window.addEventListener('lophoc:logout', () => { window.__imgbbKeyCache = null; });


// =========================================================
// PHÂN LUỒNG VAI TRÒ: hs (học sinh) | gv (giáo viên) | ql (quản lý) | admin (Boss, ẩn)
//  - admin  : toàn quyền, KHÔNG hiển thị với bất kỳ ai khác
//  - ql     : như admin nhưng KHÔNG được xoá dữ liệu hệ thống / xoá tài khoản
//  - gv     : chấm điểm, điểm danh, đóng tiền, quản lý học sinh
//  - hs     : xem thông tin cá nhân
// =========================================================
window.ROLE_LABELS = { hs: 'HỌC SINH', cuu_hs: 'CỰU HỌC SINH', gv: 'GIÁO VIÊN', ql: 'QUẢN LÝ', admin: 'QUẢN LÝ' };
window.isBoss = () => !!(window.session && window.session.role === 'admin');
window.isAdminLevel = () => !!(window.session && (window.session.role === 'admin' || window.session.role === 'ql')) || window.isDemoMode === true;
window.isStaff = () => window.isAdminLevel() || !!(window.session && window.session.role === 'gv');
window.roleLabel = (r) => window.ROLE_LABELS[r] || String(r || '').toUpperCase();

window.applyBranding = (name, logo) => { 
    document.querySelectorAll('.dynamic-app-name').forEach(el => el.innerText = name || "KIM MIN LAI"); 
    const logoEl = document.getElementById('main-login-logo'); 
    if (logoEl) { 
        if (logo) { logoEl.src = logo; logoEl.classList.remove('hidden'); } 
        else { logoEl.classList.add('hidden'); } 
    } 
    // CACHE: Lưu vào localStorage để lần sau hiện ra ngay lập tức không cần chờ Firebase
    try {
        if (name) localStorage.setItem('cachedBrandName', name);
        if (logo) localStorage.setItem('cachedBrandLogo', logo);
        else try { localStorage.removeItem('cachedBrandLogo'); } catch(e) {}
    } catch(e) {}
};
// KHÔI PHỤC branding từ cache ngay khi script chạy — logo & tên hiện trước cả khi Firebase trả về
(() => {
    try {
        const cachedName = localStorage.getItem('cachedBrandName');
        const cachedLogo = localStorage.getItem('cachedBrandLogo');
        if (cachedName || cachedLogo) {
            const apply = () => window.applyBranding(cachedName, cachedLogo);
            if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', apply);
            else apply();
        }
    } catch(e) {}
})();
window.allUsersMap = {}; // Khởi tạo mảng trống tránh lỗi Undefined ban đầu
window.myNicknames = {}; // Khởi tạo trống tránh lỗi Undefined khi chưa tải xong biệt danh
// =========================================================
// BẢN VÁ LỖI AN TOÀN TRUY XUẤT THÀNH VIÊN (CHỐNG SẬP APP)
// =========================================================
window.getSafeUserInfo = (uid) => {
    if (!uid) {
        return { name: "ẨN DANH", avatar: "https://cdn-icons-png.flaticon.com/512/149/149071.png", role: "học viên" };
    }
    
    // Nếu dữ liệu đã tải xong từ Firebase và khớp uid
    if (window.allUsersMap && window.allUsersMap[uid]) {
        return window.allUsersMap[uid];
    }
    
    // Nếu mạng chậm dữ liệu chưa về kịp, trả về dữ liệu tạm để app không bị sập lỗi code
    return {
        name: String(uid).toUpperCase() + " (Đang tải...⏳)",
        avatar: "https://cdn-icons-png.flaticon.com/512/149/149071.png",
        role: "học viên"
    };
};

window.now = () => new Date().getTime() + window.serverOffset;

window.getDateStr = (off = 0) => { 
    const d = new Date(window.now()); 
    d.setDate(d.getDate() + off); 
    const p = n => n < 10 ? '0' + n : n; 
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()); 
};

window.toggleDarkMode = (chk) => { 
    const isDark = chk.checked; 
    document.documentElement.setAttribute('data-theme', isDark ? 'dark' : 'light'); 
    localStorage.setItem('darkMode', isDark); 
};

// SỬA LỖI: Khôi phục chế độ tối đã lưu khi mở lại web (trước đây lưu mà không bao giờ đọc lại)
(() => {
    const savedDark = localStorage.getItem('darkMode') === 'true';
    if (savedDark) document.documentElement.setAttribute('data-theme', 'dark');
    document.addEventListener('DOMContentLoaded', () => {
        const t = document.getElementById('dark-mode-toggle');
        if (t) t.checked = savedDark;
    });
})();
window.escapeHTML = (str) => { 
    if (!str) return '';
    return String(str).replace(/[&<>"']/g, function(match) {
        return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[match];
    });
};


window.jsStr = (s) => String(s == null ? '' : s).replace(/\\/g, '\\\\').replace(/'/g, "\\'");

// ===== TỰ CẬP NHẬT: lệch phiên bản với sw.js trên máy chủ thì xoá cache + tải lại (tránh kẹt bản cũ) =====
window.APP_BUILD = 'v3'; // PHẢI khớp hậu tố trong sw.js (CACHE_NAME) mỗi lần bump phiên bản
(() => {
    const CHECK_KEY = 'appAutoUpdateCheckedAt';
    const check = async () => {
        try {
            const txt = await fetch('/sw.js?cb=' + Date.now(), { cache: 'no-store' }).then(r => r.text());
            const m = txt.match(/lop-hoc-cong-giao-(v\d+)/);
            if (!m || m[1] === window.APP_BUILD) return;
            const flag = 'appAutoUpdated_' + m[1];
            if (sessionStorage.getItem(flag)) return;
            sessionStorage.setItem(flag, '1');
            if (window.caches && caches.keys) {
                const ks = await caches.keys();
                await Promise.all(ks.map(k => caches.delete(k)));
            }
            if ('serviceWorker' in navigator) {
                const regs = await navigator.serviceWorker.getRegistrations();
                await Promise.all(regs.map(r => r.update().catch(() => {})));
            }
            location.reload();
        } catch (e) { /* bỏ qua */ }
    };
    setTimeout(check, 2500);
    document.addEventListener('visibilitychange', () => {
        if (document.hidden) return;
        try {
            const last = Number(localStorage.getItem(CHECK_KEY) || 0);
            if (Date.now() - last < 10 * 60 * 1000) return;
            localStorage.setItem(CHECK_KEY, String(Date.now()));
        } catch (e) { /* bỏ qua */ }
        check();
    });
})();

// TẢI THƯ VIỆN NGOÀI KHI CẦN (không chặn lúc mở app)
window.__extScripts = {};
window.loadExternalScript = (src) => {
    if (window.__extScripts[src]) return window.__extScripts[src];
    window.__extScripts[src] = new Promise((resolve, reject) => {
        const s = document.createElement('script');
        s.src = src;
        s.onload = () => resolve(true);
        s.onerror = () => { delete window.__extScripts[src]; reject(new Error('Không tải được thư viện: ' + src)); };
        document.head.appendChild(s);
    });
    return window.__extScripts[src];
};
window.loadXlsx = () => window.loadExternalScript('https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js');
window.loadHtml5Qrcode = () => window.loadExternalScript('https://unpkg.com/html5-qrcode');

const showNetworkToast = (msg, bg) => { 
    const t = document.getElementById('network-toast'); 
    if(t) { 
        t.innerText = msg; t.style.background = bg; t.classList.remove('hidden'); 
        setTimeout(() => t.classList.add('hidden'), 4000); 
    } 
};

window.addEventListener('offline', () => showNetworkToast('⚠️ Mất kết nối mạng!', '#dc3545')); 
window.addEventListener('online', () => showNetworkToast('✅ Có mạng trở lại!', '#4CAF50'));

const setOfflineStatus = () => { 
    if (window.session && window.db) { 
        window.db.ref('tracking/' + window.session.id).update({ status: 'offline', lastLogout: firebase.database.ServerValue.TIMESTAMP }); 
    } 
};

window.showToast = (msg, isSuccess = true) => {
    // Tự động tạo thẻ nếu chưa có để không phải sửa HTML
    let toast = document.getElementById('smart-toast');
    if (!toast) {
        toast = document.createElement('div');
        toast.id = 'smart-toast';
        toast.style.cssText = 'position:fixed; bottom:-100px; left:50%; transform:translateX(-50%); padding:12px 25px; border-radius:25px; color:white; font-weight:bold; z-index:999999; transition:0.4s cubic-bezier(0.68, -0.55, 0.265, 1.55); box-shadow:0 5px 15px rgba(0,0,0,0.2); pointer-events:none;';
        document.body.appendChild(toast);
    }
    
    // Set màu theo tông của web (hồng/xanh)
    toast.style.background = isSuccess ? '#4CAF50' : 'var(--pink)';
    toast.innerText = msg;
    
    // Hiệu ứng trượt lên
    toast.style.bottom = '40px';
    
    // 3 giây sau tự trượt xuống giấu đi
    clearTimeout(window.toastTimer);
    window.toastTimer = setTimeout(() => {
        toast.style.bottom = '-100px';
    }, 3000);
};

// =========================================================
// BẢN VÁ LỖI CLIPBOARD CHẠY ĐƯỢC TRÊN CẢ HTTP VÀ HTTPS
// =========================================================
window.safeCopyText = (text, successMsg = "✅ Đã sao chép thành công!") => {
    // Cách 1: Thử dùng bộ nhớ đệm tiêu chuẩn (Yêu cầu HTTPS)
    if (navigator.clipboard && navigator.clipboard.writeText) {
        // Mốc chờ 1,5 giây: clipboard treo (chưa cấp quyền) thì chuyển đường dự phòng ngay, không để giao diện đơ
        Promise.race([
            navigator.clipboard.writeText(text),
            new Promise((_, rej) => setTimeout(() => rej(new Error('clipboard timeout')), 1500))
        ])
            .then(() => {
                if (typeof window.showToast === 'function') window.showToast(successMsg);
                else alert(successMsg);
            })
            .catch(() => {
                // Nếu lỗi thì kích hoạt cơ chế dự phòng luôn
                window.fallbackCopyText(text, successMsg);
            });
    } else {
        // Cách 2: Cơ chế dự phòng cho môi trường HTTP thông thường hoặc máy cũ
        window.fallbackCopyText(text, successMsg);
    }
};

window.fallbackCopyText = (text, successMsg) => {
    const textArea = document.createElement("textarea");
    textArea.value = text;
    // Đẩy khung text ra khỏi màn hình để người dùng không nhìn thấy
    textArea.style.position = "fixed";
    textArea.style.top = "0";
    textArea.style.left = "-9999px";
    document.body.appendChild(textArea);
    
    textArea.focus();
    textArea.select();
    
    try {
        const successful = document.execCommand('copy');
        if (successful) {
            if (typeof window.showToast === 'function') window.showToast(successMsg);
            else alert(successMsg);
        } else {
            // Trường hợp trình duyệt quá cũ chặn gắt gao thì hiện hộp thoại cho người dùng tự bôi đen copy
            window.prompt("Trình duyệt chặn tự động. Em hãy tự sao chép đoạn mã bên dưới nhé:", text);
        }
    } catch (err) {
        window.prompt("Trình duyệt chặn tự động. Em hãy tự sao chép đoạn mã bên dưới nhé:", text);
    }
    
    document.body.removeChild(textArea); // Dọn dẹp thẻ sau khi dùng xong
};

// Cập nhật lại hàm Copy Link cá nhân sử dụng bộ lõi an toàn mới
window.copyMyLink = () => { 
    if(!window.session || !window.session.id) return window.showCustomAlert("LỖI", "Không tìm thấy thông tin phiên đăng nhập!", "⚠️");
    const link = location.origin + location.pathname + '?user=' + window.session.id; 
    window.safeCopyText(link, "✅ Đã copy link cá nhân!");
};

window.addEventListener('beforeunload', setOfflineStatus);
document.addEventListener('visibilitychange', () => { 
    if (document.visibilityState === 'hidden') setOfflineStatus(); 
    else if (document.visibilityState === 'visible' && window.session && window.db) { 
        window.db.ref('tracking/' + window.session.id).update({ status: 'online', lastLogin: firebase.database.ServerValue.TIMESTAMP }); 
    } 
});
// ==========================================
// BẢN VÁ: THÔNG BÁO ĐẨY (PUSH NOTI)
// ==========================================
window.requestNoti = () => {
    if (!("Notification" in window)) return;
    if (Notification.permission !== "granted") Notification.requestPermission();
};

window.pushNoti = (title, body) => {
    // SỬA LỖI: kiểm tra Notification tồn tại trước (iOS Safari không có sẽ gây crash)
    if (!("Notification" in window)) return;
    if (document.visibilityState === 'visible' || Notification.permission !== "granted") return;
    new Notification(title, {
        body: body,
        icon: (window.session && window.session.avatar) || 'https://cdn-icons-png.flaticon.com/512/149/149071.png'
    });
};

// =========================================================
// SỬA LỖI: HÀM ĐỔI AVATAR CÁ NHÂN BỊ THIẾU HOÀN TOÀN
// HTML có <input id="user-file" onchange="uploadUserAvt()"> nhưng hàm không tồn tại
// và không có gì kích hoạt hộp chọn ảnh. Nay bấm vào avatar trên thanh header để đổi.
// =========================================================
window.uploadUserAvt = async () => {
    const fileInput = document.getElementById('user-file');
    const file = fileInput && fileInput.files ? fileInput.files[0] : null;
    if (!file || !window.session) return;

    window.showCustomAlert("⏳ ĐANG XỬ LÝ", "Đang tải ảnh đại diện mới lên hệ thống...", "🖼️");
    const url = await window.uploadToImgBB(file);
    if (fileInput) fileInput.value = '';

    if (url) {
        window.db.ref('users/' + window.session.id).update({ avatar: url }).then(() => {
            window.session.avatar = url;
            const headerAvt = document.getElementById('user-avatar');
            if (headerAvt) headerAvt.src = url;
            const tabAvt = document.getElementById('my-tab-avatar');
            if (tabAvt) tabAvt.src = url;
            window.showCustomAlert("THÀNH CÔNG", "Đã cập nhật ảnh đại diện mới!", "✅");
        }).catch(err => {
            window.showCustomAlert("LỖI", "Không thể lưu ảnh: " + err.message, "❌");
        });
    } else {
        window.showCustomAlert("LỖI", "Tải ảnh thất bại! Vui lòng thử lại.", "❌");
    }
};


// ==========================================
// PHẦN 2: KHỞI TẠO FIREBASE & AUTO-SETUP
// ==========================================

function initFirebase() {
    try {
        if (typeof firebase !== 'undefined') {
            if (window.splashStage) window.splashStage('firebase');

            const c = {
                apiKey: "AIzaSyBBHyFLkeaUkswhB-Mw360MieIy_P8ELUo",
                authDomain: "quanbanh-bdd7a.firebaseapp.com",
                // QUAN TRỌNG: URL này phải khớp đúng với Realtime Database trong Firebase Console
                // (project quanbanh-bdd7a). Nếu Console ghi URL khác, sửa đúng dòng dưới.
                databaseURL: "https://quanbanh-bdd7a-default-rtdb.firebaseio.com",
                projectId: "quanbanh-bdd7a",
                storageBucket: "quanbanh-bdd7a.firebasestorage.app",
                messagingSenderId: "296303269202",
                appId: "1:296303269202:web:dc605af0cfc6775365168b",
                measurementId: "G-V6TLE6Y117"
            };
            if (!firebase.apps.length) firebase.initializeApp(c);
            window.db = firebase.database();
            if (window.splashStage) window.splashStage('db');

            window.db.ref('config/branding').once('value', s => {
                if (!s.exists()) {
                    window.db.ref('/').update({
                        "config/branding/name": "LỚP HỌC CÔNG GIÁO",
                        "config/branding/logo": "",
                        "config/maintenance": false,
                        "users/admin/name": "ANH QUÂN",
                        "users/admin/role": "admin",
                        "users/admin/allowPrivate": true,
                        "users/admin/isLocked": false
                    }).then(() => {
                        window.showCustomAlert("✅ Đã tự động khôi phục dữ liệu gốc! Đang tải lại app...");
                        location.reload();
                    }).catch(err => {
                        window.showCustomAlert("🚨 LỖI GHI DỮ LIỆU: " + err.message);
                    });
                }
            }).catch(err => {
                window.showCustomAlert("🚨 LỖI ĐỌC DỮ LIỆU: " + err.message + "\n👉 Hãy kiểm tra Firebase Rules!");
            });

            window.db.ref('.info/serverTimeOffset').on('value', s => window.serverOffset = s.val() || 0);

            // Đồng bộ NỘI QUY từ Firebase → cập nhật realtime cho toàn bộ học viên
            window.db.ref('config/classRules').on('value', s => {
                const box = document.getElementById('rules-content-box');
                if (!box) return;
                const val = s && s.val();
                if (val && typeof val === 'string' && val.trim()) {
                    const lines = val.split('\n').map(l => l.trim()).filter(Boolean);
                    box.innerHTML = lines.map((line, i) => {
                        const clean = line.replace(/^\d+[\.\)]\s*/, '');
                        return `<p>${(i + 1)}. ${clean.replace(/</g, '&lt;')}</p>`;
                    }).join('');
                }
            });

            window.db.ref('config/branding').on('value', s => {
                if (s.exists()) {
                    const d = s.val();
                    window.applyBranding(d.name, d.logo);
                    if (d.splashLogo) localStorage.setItem('savedSplashLogo', d.splashLogo);
                    if (d.splashLogo) { const _sp = document.getElementById('custom-splash-img'); if (_sp) _sp.src = d.splashLogo; }
                    else { try { localStorage.removeItem('savedSplashLogo'); } catch(e) {} const _sp = document.getElementById('custom-splash-img'); if (_sp) _sp.src = '/icons/icon-512.png'; }
                    const _bn = document.getElementById('brand-name-input');
                    if (_bn && document.activeElement !== _bn) _bn.value = d.name || '';
                    if (typeof window.__fillBrandCurrents === 'function') window.__fillBrandCurrents(d);
                }
                if (window.splashStage) window.splashStage('config');
                const splash = document.getElementById('splash-screen');
                const login = document.getElementById('login-screen');
                if (splash && !window.session) {
                    // TẢI TOÀN BỘ users (học sinh, giáo viên, admin) trước khi vào app
                    window.db.ref('users').once('value').then(snap => {
                        try {
                            const all = snap.val() || {};
                            const total = Object.keys(all).length;
                            const stat = document.getElementById('splash-status-text');
                            if (stat) stat.textContent = 'Đang tải dữ liệu học sinh, giáo viên, admin (' + total + ' người)';
                        } catch(e) {}
                        if (window.splashStage) window.splashStage('users');
                        if (window.splashStage) window.splashStage('rules');
                        if (window.splashStage) window.splashStage('ready');
                        // Đợi thanh % thật sự chạm 100 rồi mới ẩn
                        setTimeout(() => {
                            if (window.splashDone) window.splashDone();
                            setTimeout(() => {
                                splash.style.display = 'none';
                                splash.classList.add('hidden');
                                if (login) login.classList.remove('hidden');
                            }, 350);
                        }, 180);
                    }).catch(err => {
                        // Có lỗi vẫn cho vào để không kẹt splash
                        if (window.splashDone) window.splashDone();
                        setTimeout(() => {
                            splash.style.display = 'none';
                            splash.classList.add('hidden');
                            if (login) login.classList.remove('hidden');
                        }, 650);
                    });
                } else if (login && !window.session) {
                    login.classList.remove('hidden');
                }
            }, err => {
                window.showCustomAlert("🚨 LỖI TẢI GIAO DIỆN: " + err.message);
                document.getElementById('splash-screen').classList.add('hidden');
                document.getElementById('login-screen').classList.remove('hidden');
            });
        }
    } catch (e) {
        window.showCustomAlert("🚨 LỖI HỆ THỐNG: " + e.message);
    }
}
// ==========================================
// PHẦN 3: XỬ LÝ ĐĂNG NHẬP & ĐĂNG XUẤT
// ==========================================
// =========================================================
// NÂNG CẤP BẢO MẬT: MODAL NỘI QUY + CHỐNG DÒ MẬT KHẨU
// =========================================================
window.openRulesAgreement = (e) => {
    if (e) e.preventDefault();
    const m = document.getElementById('rules-agreement-modal');
    if (m) m.classList.remove('hidden');
};
window.closeRulesAgreement = () => {
    const m = document.getElementById('rules-agreement-modal');
    if (m) m.classList.add('hidden');
};
window.agreeRulesAndClose = () => {
    const chk = document.getElementById('agree-rules');
    if (chk) {
        chk.checked = true;
        localStorage.setItem('rulesAgreed', 'true'); // Thêm dòng này để lưu vào máy
    }
    window.closeRulesAgreement();
};

// Chống hacker dò mật khẩu: khóa tạm 30 giây sau 5 lần sai liên tiếp
window.SEC_MAX_FAILS = 5;
window.SEC_LOCK_MS = 30000;
window.secIsLocked = () => {
    const until = parseInt(localStorage.getItem('secLockUntil') || '0', 10);
    if (Date.now() < until) return Math.ceil((until - Date.now()) / 1000);
    return 0;
};
window.secLoginFail = () => {
    const fails = parseInt(localStorage.getItem('secFails') || '0', 10) + 1;
    localStorage.setItem('secFails', fails);
    if (fails >= window.SEC_MAX_FAILS) {
        localStorage.setItem('secLockUntil', Date.now() + window.SEC_LOCK_MS);
        localStorage.setItem('secFails', '0');
    }
};
window.secLoginReset = () => {
    localStorage.removeItem('secFails');
    localStorage.removeItem('secLockUntil');
};

// ===== BẢNG KHOÁ TÀI KHOẢN + KHÁNG CÁO (gửi đúng 1 lần tới người khoá) =====
window.__pendingLock = null;

window.showLockBoard = (d, uid, loginBtn) => {
    try {
        const lockedBy = (d && d.lockedBy) || 'admin';
        window.__pendingLock = {
            uid,
            name: (d && d.name) || uid,
            role: (d && d.role) || 'hs',
            reason: (d && d.lockReason) || 'Vi phạm nội quy',
            lockedBy,
            lockedByName: (d && d.lockedByName) || '',
            appealSent: !!(d && d.appealSent),
            decision: (d && d.appealDecision) || '',
            btn: loginBtn || null
        };
        const who = document.getElementById('lock-board-who');
        if (who) who.innerText = 'Tài khoản: ' + uid.toUpperCase() + ' • ' + window.__pendingLock.name;
        const rt = document.getElementById('lock-reason-text');
        if (rt) rt.innerText = window.__pendingLock.reason;
        const by = document.getElementById('lock-by-text');
        if (by) by.innerText = window.__pendingLock.lockedByName
            ? 'Người khoá: ' + window.__pendingLock.lockedByName + ' (' + lockedBy.toUpperCase() + ')'
            : 'Người khoá: Ban quản trị';
        const zone = document.getElementById('lock-appeal-zone');
        const done = document.getElementById('lock-appeal-done');
        const ta = document.getElementById('lock-appeal-text');
        const cnt = document.getElementById('lock-appeal-count');
        const btn = document.getElementById('lock-appeal-btn');
        if (window.__pendingLock.appealSent) {
            if (zone) zone.classList.add('hidden');
            if (done) {
                done.innerText = window.__pendingLock.decision === 'rejected'
                    ? '🚫 Kháng cáo đã được xem xét — tài khoản vẫn bị khoá. Vui lòng xem lại lý do ở trên.'
                    : '✅ Bạn đã gửi kháng cáo. Vui lòng chờ người khoá xem xét.';
                done.classList.remove('hidden');
            }
        } else {
            if (zone) zone.classList.remove('hidden');
            if (done) done.classList.add('hidden');
            if (ta) { ta.value = ''; if (!ta.__lockBound) { ta.__lockBound = true; ta.addEventListener('input', () => { const c2 = document.getElementById('lock-appeal-count'); if (c2) c2.innerText = ta.value.length + '/100'; }); } }
            if (cnt) cnt.innerText = '0/100';
            if (btn) { btn.disabled = false; btn.innerText = 'GỬI KHÁNG CÁO'; }
        }
        const modal = document.getElementById('lock-board-modal');
        if (modal) modal.classList.remove('hidden');
        if (!window.__pendingLock.appealSent && ta) setTimeout(() => { try { ta.focus({ preventScroll: true }); } catch (e) {} }, 120);
    } catch (e) { /* bỏ qua */ }
};

window.closeLockBoard = () => {
    const modal = document.getElementById('lock-board-modal');
    if (modal) modal.classList.add('hidden');
    const p = window.__pendingLock;
    window.__pendingLock = null;
    const done = () => {
        if (p && p.btn) { p.btn.innerText = 'VÀO HỆ THỐNG 🚀'; p.btn.disabled = false; }
    };
    try { firebase.auth().signOut().catch(() => {}).finally(done); } catch (e) { done(); }
};

window.submitLockAppeal = async () => {
    const p = window.__pendingLock;
    if (!p || p.appealSent) return;
    const ta = document.getElementById('lock-appeal-text');
    const btn = document.getElementById('lock-appeal-btn');
    const txt = ta ? ta.value.trim().slice(0, 100) : '';
    if (!txt) return window.showCustomAlert('THIẾU NỘI DUNG', 'Em hãy viết vài dòng trình bày trước khi gửi kháng cáo nhé!', '✏️');
    if (!window.db) return window.showCustomAlert('LỖI KẾT NỐI', 'Cơ sở dữ liệu chưa sẵn sàng!', '❌');
    if (btn) { btn.disabled = true; btn.innerText = 'ĐANG GỬI...'; }
    try {
        const content = '🆘 KHÁNG CÁO MỞ KHOÁ — Tài khoản ' + p.uid + ' (' + p.name + '): ' + txt;
        await window.db.ref('announcements').push().set({
            content,
            target: p.lockedBy,
            kind: 'info',
            timestamp: typeof window.now === 'function' ? window.now() : Date.now(),
            senderId: p.uid,
            senderRole: p.role
        });
        await window.db.ref('users/' + p.uid).update({
            appealSent: true,
            appealText: txt,
            appealAt: firebase.database.ServerValue.TIMESTAMP,
            appealTo: p.lockedBy
        });
        p.appealSent = true;
        const zone = document.getElementById('lock-appeal-zone');
        const doneNote = document.getElementById('lock-appeal-done');
        if (zone) zone.classList.add('hidden');
        if (doneNote) doneNote.classList.remove('hidden');
        if (typeof window.showToast === 'function') window.showToast('🆘 Đã gửi kháng cáo tới người khoá!');
    } catch (e) {
        if (btn) { btn.disabled = false; btn.innerText = 'GỬI KHÁNG CÁO'; }
        window.showCustomAlert('CHƯA GỬI ĐƯỢC', (e && e.message) || String(e), '❌');
    }
};

window.handleLogin = () => {
    const i = document.getElementById('username').value.trim().toLowerCase(); 
    const p = document.getElementById('password').value.trim(); 
    const b = document.getElementById('login-btn');
    
    // BẢO MẬT: Kiểm tra khóa tạm thời do nhập sai nhiều lần
    const lockSecs = window.secIsLocked();
    if (lockSecs > 0) {
        return window.showCustomAlert('BẢO VỆ CHỐNG HACKER 🛡️', 'Nhập sai quá nhiều lần! Vui lòng chờ ' + lockSecs + ' giây rồi thử lại.', '🔒');
    }

    // Kiểm tra tích đồng ý nội quy
    const agreeChk = document.getElementById('agree-rules');
    if (agreeChk && !agreeChk.checked) {
        const row = document.querySelector('.rules-agree-row');
        if (row) {
            row.classList.remove('rules-shake');
            void row.offsetWidth;
            row.classList.add('rules-shake');
        }
        return window.showCustomAlert('CHƯA ĐỒNG Ý NỘI QUY', 'Em hãy tích vào ô đồng ý Nội quy trước khi vào hệ thống nhé!', '📜');
    }
    
    if (!i || !p) return window.showCustomAlert('LỖI ĐĂNG NHẬP', 'Vui lòng điền đủ ID và Mật khẩu!', '⚠️'); 
    
    b.innerText = "ĐANG TẢI..."; 
    b.disabled = true;
    const emailAo = i + '@kimminlai.com';

    firebase.auth().signInWithEmailAndPassword(emailAo, p).then(() => {
        window.secLoginReset(); // Đăng nhập đúng: xóa bộ đếm sai
        // BẢO MẬT: ghi bản đồ uid -> id để RULE MÁY CHỦ tự xác định vai trò
        // (không tin vào vai trò do trình duyệt khai báo)
        try {
            const cu = firebase.auth().currentUser;
            if (cu) window.db.ref('uid_map/' + cu.uid).set(i);
        } catch (e) {}
        window.db.ref('users/' + i).once('value').then(s => {
            if (i === 'admin') { 
                window.session = { 
                    id: i, role: 'admin', name: 'ANH QUÂN', 
                    avatar: s.val()?.avatar || 'https://cdn-icons-png.flaticon.com/512/149/149071.png', 
                    allowPrivate: true 
                }; 
                try { localStorage.setItem('cachedAvatar_' + i, window.session.avatar); localStorage.setItem('cachedName_' + i, window.session.name || ''); localStorage.setItem('lastLoginId', i); } catch(e) {}

                window.db.ref('tracking/' + i).update({ status: 'online', lastLogin: firebase.database.ServerValue.TIMESTAMP });
                // TỰ PHỤC HỒI BOSS: nếu bản ghi users/admin bị mất (vd chạy nhầm bản app cũ xoá sạch),
                // tạo lại ngay khi Boss đăng nhập để app không khoá cửa vĩnh viễn.
                window.db.ref('users/admin').once('value').then(s2 => {
                    if (!s2.exists()) {
                        return window.db.ref('users/admin').set({ name: 'ANH QUÂN', role: 'admin', allowPrivate: true, isLocked: false });
                    }
                    const adm = s2.val() || {};
                    if (adm.role !== 'admin') return window.db.ref('users/admin').update({ role: 'admin' });
                }).catch(() => {}).finally(() => window.startIntro());
            } else if (s.exists()) {
                const d = s.val();
                if (d.isLocked) {
                    // Hiện bảng khoá + lý do + ô kháng cáo (chưa đăng xuất để gửi kháng cáo còn phiên hợp lệ)
                    window.showLockBoard(d, i, b);
                } else {
                    window.session = { 
                        id: i, role: d.role, name: d.name, 
                        avatar: d.avatar || 'https://cdn-icons-png.flaticon.com/512/149/149071.png', 
                        allowPrivate: d.allowPrivate !== false 
                    }; 
                    try { localStorage.setItem('cachedAvatar_' + i, window.session.avatar); localStorage.setItem('cachedName_' + i, window.session.name || ''); localStorage.setItem('lastLoginId', i); } catch(e) {}

                    window.db.ref('tracking/' + i).update({ status: 'online', lastLogin: firebase.database.ServerValue.TIMESTAMP }); 
                    window.startIntro();
                }
            } else {
                // VÁ LỖI TẠI ĐÂY: Phát hiện tài khoản đã bị xóa khỏi Database (Bóng ma)
                window.showCustomAlert('TÀI KHOẢN ĐÃ BỊ XÓA', 'Tài khoản này không còn tồn tại trên hệ thống!', '❌');
                firebase.auth().signOut();
                b.innerText = "VÀO HỆ THỐNG 🚀"; 
                b.disabled = false;
            }
        });
    }).catch((error) => { 
        b.innerText = "VÀO HỆ THỐNG 🚀"; 
        b.disabled = false; 
        window.secLoginFail(); // Đếm số lần sai để chống dò mật khẩu
        let errorMsg = 'Sai ID hoặc Mật khẩu! Các em nhập lại nhé hoặc SOS nha😘';
        if (error.code === 'auth/network-request-failed') {
            errorMsg = 'Lỗi kết nối mạng, vui lòng thử lại sau!';
        }
        window.showCustomAlert('ĐĂNG NHẬP THẤT BẠI', errorMsg, '❌');
    });
};

window.handleLogout = () => {
    // VÁ: xoá PIN cache + detach mọi listener theo session cũ
    try { window.dispatchEvent(new Event('lophoc:logout')); } catch (e) {}
    try {
        if (window._usersRef) window._usersRef.off();
        if (window._userPassRef) window._userPassRef.off();
        if (window.paymentRef) window.paymentRef.off();
        if (window.currentChatRef) window.currentChatRef.off();
        if (window.typingRef) window.typingRef.off();
        if (window._annRef) window._annRef.off();
        window._annRef = null; window.__renderAnnouncementsFromCache = null; window.__annFilter = 'all';
        window._usersRef = window._userPassRef = window.paymentRef = window.currentChatRef = window.typingRef = null;
    } catch(e) { console.warn('[logout cleanup]', e); }
 
    if (window.session && window.db) {
        window.db.ref('tracking/' + window.session.id).update({ status: 'offline', lastLogout: firebase.database.ServerValue.TIMESTAMP }).catch(() => {}).then(() => {
            firebase.auth().signOut().finally(() => location.reload());
        }); 
    } else {
        location.reload(); 
    }
};
// ==========================================
// PHẦN 4: CHUẨN BỊ DỮ LIỆU & VÀO APP
// ==========================================

window.prepareAppData = async () => {
    // =========================================================
    // TẢI DỮ LIỆU PHÂN LUỒNG THEO VAI TRÒ
    //  - Học sinh (hs / cuu_hs): CHỈ tải hồ sơ + điểm + bạn bè của CHÍNH MÌNH.
    //    (users tải "gọn" chỉ để hiển thị tên/avatar khi chat, KHÔNG tải điểm HS khác.)
    //  - Giáo viên (gv): tải toàn bộ danh sách users + toàn bộ điểm + tracking
    //    để phục vụ chấm điểm / điểm danh / đóng tiền.
    //  - Quản trị: tải TẤT CẢ — thêm payments, payment_history…
    // =========================================================
    try {
        const role = window.session.role;
        const uid = window.session.id;
        const dataPromises = [
            window.db.ref('users').once('value'),   // cần cho chat/kết nối
            window.db.ref('config').once('value')
        ];

        if (role === 'admin' || role === 'ql') {
            // ADMIN — tải TẤT CẢ
            dataPromises.push(window.db.ref('grades').once('value'));
            dataPromises.push(window.db.ref('tracking').once('value'));
            dataPromises.push(window.db.ref('payments').once('value'));
                            dataPromises.push(window.db.ref('payment_history').limitToLast(200).once('value'));
            dataPromises.push(window.db.ref(`friends/${uid}`).once('value'));
        } else if (role === 'gv') {
            // GIÁO VIÊN — tải toàn bộ điểm + tracking để làm việc với HS
            dataPromises.push(window.db.ref('grades').once('value'));
            dataPromises.push(window.db.ref('tracking').once('value'));
            dataPromises.push(window.db.ref('payments').once('value'));
            dataPromises.push(window.db.ref(`friends/${uid}`).once('value'));
        } else {
            // HỌC SINH / CỰU HỌC SINH — CHỈ dữ liệu cá nhân, không đụng HS khác
            dataPromises.push(window.db.ref(`friends/${uid}`).once('value'));
            dataPromises.push(window.db.ref(`grades/${uid}`).once('value'));
            dataPromises.push(window.db.ref(`payments/${uid}`).once('value'));
        }
        await Promise.all(dataPromises);
    } catch (e) {
        console.error("Lỗi chuẩn bị dữ liệu:", e);
    }
};

window.startIntro = () => {
    document.getElementById('login-screen').classList.add('hidden');

    // Không re-show splash nữa (nó chỉ dành cho lần boot đầu). Dùng luôn
    // intro-overlay để hiển thị avatar + vòng xoay trong lúc chuẩn bị dữ liệu,
    // tránh xung đột với MutationObserver của splash gây màn hình đen/trắng.
    const splash = document.getElementById('splash-screen');
    if (splash) {
        splash.__hidden = true;
        splash.classList.add('splash-out','hidden');
        splash.style.setProperty('display','none','important');
        try { if (window.__splashObserver) window.__splashObserver.disconnect(); } catch(_){}
    }

    const o   = document.getElementById('intro-overlay');
    const img = document.getElementById('intro-img');
    if (img && window.session && window.session.avatar) img.src = window.session.avatar;
    if (o) {
        o.classList.remove('hidden');
        o.style.removeProperty('display');
        o.style.opacity = '1';
    }

    // CHỐNG TREO: nếu mạng chậm / Firebase không phản hồi, vẫn vào app sau 7 giây
    const _prep = Promise.resolve(window.prepareAppData ? window.prepareAppData() : null);
    const _timeout = new Promise(res => setTimeout(res, 7000));
    // PHAO CỨU SINH: dù có chuyện gì, tối đa 12 giây phải vào được app
    if (window.__enterGuard) clearTimeout(window.__enterGuard);
    window.__enterGuard = setTimeout(() => {
        const m = document.getElementById('main-screen');
        if (m && m.classList.contains('hidden')) {
            console.warn('[startIntro] guard: ép vào app');
            try { window.enterApp(); } catch (e) {
                console.error(e);
                m.classList.remove('hidden'); m.style.removeProperty('display');
            }
        }
        const ov = document.getElementById('intro-overlay');
        if (ov) { ov.classList.add('hidden'); ov.style.setProperty('display','none','important'); }
    }, 12000);

    Promise.race([_prep, _timeout])
        .catch(e => console.error('prepareAppData error:', e))
        .finally(() => {
            setTimeout(() => {
                document.body.classList.add('shrink-anim');
                setTimeout(() => {
                    document.body.classList.remove('shrink-anim');
                    if (o) {
                        o.classList.add('hidden');
                        o.style.setProperty('display','none','important');
                        o.style.opacity = '0';
                    }
                    if (window.__enterGuard) { clearTimeout(window.__enterGuard); window.__enterGuard = null; }
                    try { window.enterApp(); }
                    catch (err) {
                        console.error('enterApp error:', err);
                        // fallback: chắc chắn hiện main-screen
                        const m = document.getElementById('main-screen');
                        if (m) { m.classList.remove('hidden'); m.style.removeProperty('display'); }
                    }
                }, 850);
            }, 300);
        });
};

window.enterApp = () => { 
    // CHỐT AN TOÀN: ép ẩn splash + intro-overlay bằng inline style + hidden class.
    // Vì cả 2 lớp phủ này có z-index rất cao (99999 / 10000) — nếu còn sót
    // sẽ che kín main-screen thành 1 màu đen/trắng đúng như lỗi bạn gặp.
    ['splash-screen','intro-overlay'].forEach(id => {
        const el = document.getElementById(id);
        if (!el) return;
        el.__hidden = true;
        el.classList.add('hidden');
        el.style.setProperty('display','none','important');
        el.style.opacity = '0';
    });
    try { if (window.__splashObserver) window.__splashObserver.disconnect(); } catch(_){}

    // VÁ LỖI: Gọi xin quyền thông báo ngay khi vào app
    if(typeof window.requestNoti === 'function') window.requestNoti();

    const ms = document.getElementById('main-screen');
    try { if (window.db && window.session) window.db.ref('tracking/' + window.session.id).onDisconnect().update({ status: 'offline', lastLogout: firebase.database.ServerValue.TIMESTAMP }); } catch (e) {}
    if (ms) { ms.classList.remove('hidden'); ms.style.removeProperty('display'); }
    document.getElementById('display-name-real').innerText = window.session.name; 
    document.getElementById('display-role').innerText = window.roleLabel(window.session.role); 
    document.getElementById('user-avatar').src = window.session.avatar; 
    
    // Khung soạn thông báo luôn ẩn mặc định; chỉ mở khi bấm nút "Đăng thông báo"
    const editorZone = document.getElementById('rules-editor-zone');
    if (editorZone) editorZone.classList.add('hidden');

    const r = window.session.role;
const adminTabs = ['nav-myprofile', 'nav-connect', 'nav-chat', 'nav-ai', 'nav-personal', 'nav-attendance', 'nav-payments', 'nav-manage', 'nav-rules', 'nav-tracking', 'nav-avatar', 'nav-users', 'nav-branding', 'nav-settings', 'nav-pincenter', 'nav-clear-data'];
const qlTabs = ['nav-myprofile', 'nav-connect', 'nav-chat', 'nav-ai', 'nav-personal', 'nav-attendance', 'nav-payments', 'nav-manage', 'nav-rules', 'nav-tracking', 'nav-avatar', 'nav-users', 'nav-branding', 'nav-settings'];
const hsTabs = ['nav-myprofile', 'nav-connect', 'nav-chat', 'nav-ai', 'nav-personal', 'nav-rules', 'nav-settings'];
const gvTabs = ['nav-myprofile', 'nav-connect', 'nav-chat', 'nav-ai', 'nav-attendance', 'nav-payments', 'nav-manage', 'nav-rules', 'nav-users', 'nav-settings'];

    
    document.querySelectorAll('.nav-btn').forEach(b => { 
        if (!b.onclick || !b.onclick.toString().includes('handleLogout')) b.classList.add('hidden'); 
    });

    let activeTabs = (window.isBoss() || window.isDemoMode) ? adminTabs : (r === 'ql' ? qlTabs : (r === 'gv' ? gvTabs : hsTabs));
    // Cựu học sinh không cần tab Thông báo
    if (r === 'cuu_hs') activeTabs = activeTabs.filter(t => t !== 'nav-rules');
    activeTabs.forEach(id => { 
        const btn = document.getElementById(id); 
        if(btn) btn.classList.remove('hidden');     
    });

    // Màu phụng vụ chỉ dành cho Admin/Quản lý; vai trò khác chỉ giữ Chế độ tối
    {
        const lz = document.getElementById('liturgy-theme-zone');
        if (lz) lz.classList.toggle('hidden', !window.isAdminLevel());
    }

    {
        const roleSelect = document.getElementById('new-role');
        if (roleSelect && !window.isBoss()) {
            for (let i = 0; i < roleSelect.options.length; i++) {
                if (roleSelect.options[i].value === 'ql') roleSelect.options[i].style.display = 'none';
            }
        }
    }
    if (window.session.role === 'gv') {
        const roleSelect = document.getElementById('new-role');
        if (roleSelect) {
            for (let i = 0; i < roleSelect.options.length; i++) {
                if (roleSelect.options[i].value === 'gv') roleSelect.options[i].style.display = 'none'; 
            }
            roleSelect.value = 'hs'; 
        }
    }

    if (window.isAdminLevel() || window.isDemoMode) { 
        window.switchTab('manage'); 
        if(typeof window.loadUsers === 'function') window.loadUsers(); 
        if(typeof window.loadTracking === 'function') window.loadTracking(); 
        if(typeof window.loadMasterGrades === 'function') window.loadMasterGrades(); 
        if(typeof window.loadAdminSpy === 'function') window.loadAdminSpy(); 
    } 
    else if (r === 'gv') { 
        window.switchTab('manage'); 
        if(typeof window.loadUsers === 'function') window.loadUsers(); 
        if(typeof window.loadMasterGrades === 'function') window.loadMasterGrades(); 
    } 
    else { 
        window.switchTab('connect'); 
        if(typeof window.loadUsers === 'function') window.loadUsers(); 
    }

    const qrEl = document.getElementById('connect-my-qr');
    if(qrEl) qrEl.src = `https://api.qrserver.com/v1/create-qr-code/?size=150x150&data=user=${window.session.id}`;

    if(typeof window.initBankCardUI === 'function') window.initBankCardUI(); 
    if(typeof window.loadRealtime === 'function') window.loadRealtime(); 
    if(typeof window.loadFriendRequests === 'function') window.loadFriendRequests();

    // BẢN VÁ: HỆ THỐNG XỬ LÝ CHẤM ĐỎ THÔNG MINH
    window.db.ref('unread/' + window.session.id).on('value', s => {
        let unreadObj = s.val() || {};
        
        // CHỐNG CHẤM ĐỎ ẢO: Nếu đang mở khung chat của ai, tự động "Đã xem" tin nhắn của người đó luôn
        if (window.currentPrivateConvo) {
    const ids = window.currentPrivateConvo.split('_');
    const targetId = window.currentPrivateTarget || (ids[0] === window.session.id ? ids.slice(1).join('_') : ids[0]);
            
            if (unreadObj[targetId]) {
                window.db.ref('unread/' + window.session.id + '/' + targetId).remove();
                delete unreadObj[targetId]; 
            }
        }

        const hasUnread = Object.keys(unreadObj).length > 0;
        const dots = ['main-noti-dot', 'menu-noti-dot', 'private-noti-dot'];
        
        dots.forEach(id => {
            const el = document.getElementById(id);
            if(el) el.classList[hasUnread ? 'remove' : 'add']('hidden');
        });
        
        window.unreadData = hasUnread ? unreadObj : null;
        
        // Gộp các cập nhật dồn dập (nhiều tin nhắn cùng lúc) thành 1 lần vẽ
        clearTimeout(window.__unreadUiTimer);
        window.__unreadUiTimer = setTimeout(() => {
            if(typeof window.renderRecentChats === 'function') window.renderRecentChats();
            if(typeof window.loadAnnouncements === 'function') window.loadAnnouncements();
        }, 600);
    });

    const urlParams = new URLSearchParams(window.location.search); 
    const targetUser = urlParams.get('user');
    if(targetUser && targetUser !== window.session.id && typeof window.openUserProfile === 'function') { 
        window.openUserProfile(targetUser); 
    }
};

// ==========================================
// PHẦN 5: ĐIỀU KHIỂN GIAO DIỆN MODAL & TAB
// ==========================================

window.toggleModal = (id, show) => { 
    const m = document.getElementById(id); 
    if (m) m.classList[show ? 'remove' : 'add']('hidden'); 
};

window.toggleSidebar = (show) => { 
    const s = document.getElementById('sidebar'); 
    if (s) { 
        s.classList[show ? 'add' : 'remove']('open'); 
        if(show && window.session) {
            const dot = document.getElementById('main-noti-dot');
            if(dot) dot.classList.add('hidden');
        }
    } 
};

window.switchTab = (id) => { 
    document.querySelectorAll('.tab-pane').forEach(t => t.classList.add('hidden')); 
    const tb = document.getElementById('tab-' + id); 
    if (tb) { 
        tb.classList.remove('hidden'); 
        tb.classList.add('fade-in'); 
    }
    window.toggleSidebar(false); 
    
    if(id === 'chat') { 
        if(typeof window.openChatChannel === 'function') window.openChatChannel('global'); 
        const dot = document.getElementById('menu-noti-dot');
        if(dot) dot.classList.add('hidden'); 
    } 
    if(id === 'myprofile' && typeof window.loadMyProfileTab === 'function') { 
        window.loadMyProfileTab(); 
    } 
};

window.initBankCardUI = () => {
    if(!window.session) return;
    const nameEl = document.getElementById('my-bank-name');
    const idEl = document.getElementById('my-bank-id');
    const avtEl = document.getElementById('my-bank-avt');
    
    if(nameEl) nameEl.innerText = window.session.name;
    if(idEl) idEl.innerText = "ID: " + window.session.id.toUpperCase();
    if(avtEl) avtEl.src = window.session.avatar;
};

// CÔNG THỨC TÍNH ĐIỂM (DÙNG CHUNG)
window.calcGPA = (m, p, t, thi) => {
    const vm = parseFloat(m) || 0, vp = parseFloat(p) || 0, vt = parseFloat(t) || 0, vth = parseFloat(thi) || 0;
    if (vth === 0) return "0.0";
    const g = (vm + vp + (vt * 2) + (vth * 3)) / 7;
    return isNaN(g) ? "0.0" : g.toFixed(1);
};

window.calcYearly = (a1, a2) => { 
    const v1 = parseFloat(a1) || 0; 
    const v2 = parseFloat(a2) || 0; 
    if (v2 === 0) return "-"; // KHÔNG CÒN ĐIỀU KIỆN isHk2Locked NỮA
    const y = (v1 + (v2 * 2)) / 3; 
    return isNaN(y) ? "0.0" : y.toFixed(1); 
};

// TẢI ĐIỂM CÁ NHÂN CHO HỌC SINH (HIỂN THỊ TRỰC TIẾP, KHÔNG KHÓA KỲ 2)
window.loadRealtime = () => {
    if (!window.session || (window.session.role !== 'hs' && window.session.role !== 'cuu_hs')) return;
    
    if (window._myGradesRef) { try { window._myGradesRef.off(); } catch(e){} }
    window._myGradesRef = window.db.ref('grades/' + window.session.id);
    window._myGradesRef.on('value', sn => {
        const g = sn.val() || {}; 
        const h1 = g.hk1 || { m: 0, p: 0, t: 0, thi: 0, hk: '-' }; 
        const h2 = g.hk2 || { m: 0, p: 0, t: 0, thi: 0, hk: '-' };
        
        const t1 = window.calcGPA(h1.m, h1.p, h1.t, h1.thi); 
        const t2 = window.calcGPA(h2.m, h2.p, h2.t, h2.thi); 
        const cn = window.calcYearly(t1, t2);
        
        const ui = document.getElementById('personal-grades-ui'); 
        if (ui) {
            ui.innerHTML = `<div class="scroll-x"><table class="master-table"><tr><th class="sticky-col">KỲ</th><th>M</th><th>15P</th><th>1T</th><th>THI</th><th>TB</th><th>H.KIỂM</th></tr><tr><td class="sticky-col"><b>HK1</b></td><td>${window.escapeHTML(String(h1.m))}</td><td>${window.escapeHTML(String(h1.p))}</td><td>${window.escapeHTML(String(h1.t))}</td><td>${window.escapeHTML(String(h1.thi))}</td><td style="color:var(--pink);font-weight:bold;">${window.escapeHTML(String(t1))}</td><td><b style="color:#4CAF50">${window.escapeHTML(String(h1.hk || '-'))}</b></td></tr><tr><td class="sticky-col"><b>HK2</b></td><td>${window.escapeHTML(String(h2.m))}</td><td>${window.escapeHTML(String(h2.p))}</td><td>${window.escapeHTML(String(h2.t))}</td><td>${window.escapeHTML(String(h2.thi))}</td><td style="color:var(--pink);font-weight:bold;">${window.escapeHTML(String(t2))}</td><td><b style="color:#4CAF50">${window.escapeHTML(String(h2.hk || '-'))}</b></td></tr><tr><td class="sticky-col"><b>CẢ NĂM</b></td><td colspan="4" style="text-align:right"><b>TỔNG KẾT:</b></td><td colspan="2" style="color:red;font-size:18px;font-weight:bold;">${window.escapeHTML(String(cn))}</td></tr></table></div>`;
        }
    });
};
// =====================================================================
// MÁY QUÉT QR TOÀN MÀN HÌNH (KẾT BẠN) - STYLE NGÂN HÀNG
// =====================================================================
window.__qrFs = { instance: null, torchOn: false, running: false };

window.startQRScanner = () => window.openFullScanner();
window.stopQRScanner  = () => window.closeFullScanner();

window.openFullScanner = async () => {
    const overlay = document.getElementById('qr-fullscreen-scanner');
    if (!overlay) return;
    try { await window.loadHtml5Qrcode(); }
    catch (e) { return window.showCustomAlert('LỖI', 'Không tải được thư viện quét QR. Kiểm tra kết nối mạng!'); }
    overlay.classList.remove('hidden');
    // Reset trạng thái đèn flash
    const torchBtn = document.getElementById('qr-fs-torch');
    if (torchBtn) torchBtn.classList.remove('active');
    window.__qrFs.torchOn = false;

    if (typeof Html5Qrcode === 'undefined') {
        window.showCustomAlert('LỖI', 'Thư viện quét QR chưa sẵn sàng, vui lòng tải lại trang!');
        return;
    }

    // Tạo instance mới cho mỗi lần mở
    try {
        window.__qrFs.instance = new Html5Qrcode('qr-fs-reader', { verbose: false });
    } catch (e) {
        console.error(e);
        window.showCustomAlert('LỖI KHỞI TẠO', 'Không thể khởi tạo máy quét: ' + e.message);
        return;
    }

    const config = {
        fps: 15,
        qrbox: { width: 260, height: 260 },
        aspectRatio: window.innerHeight / window.innerWidth,
        disableFlip: false
    };

    window.__qrFs.instance.start(
        { facingMode: { exact: 'environment' } },
        config,
        (decodedText) => window.__handleConnectQR(decodedText),
        () => { /* im lặng lỗi từng khung */ }
    ).then(() => {
        window.__qrFs.running = true;
    }).catch(() => {
        // Fallback: một số máy không hỗ trợ 'exact', thử lại với facingMode thường
        window.__qrFs.instance.start(
            { facingMode: 'environment' },
            config,
            (decodedText) => window.__handleConnectQR(decodedText),
            () => {}
        ).then(() => { window.__qrFs.running = true; })
         .catch((err) => {
            console.error('Lỗi mở camera:', err);
            window.showCustomAlert('KHÔNG MỞ ĐƯỢC CAMERA', 'Vui lòng cấp quyền camera cho trình duyệt rồi thử lại.\n\n' + (err?.message || err));
            window.closeFullScanner();
        });
    });
};

window.__handleConnectQR = (decodedText) => {
    if (!decodedText) return;
    if (decodedText.includes('user=')) {
        const uid = decodedText.split('user=')[1].split('&')[0];
        window.closeFullScanner();
        if (typeof window.openUserProfile === 'function') window.openUserProfile(uid);
    } else {
        window.closeFullScanner();
        window.showCustomAlert('❌ LỖI', 'Mã QR này không thuộc hệ thống lớp học!');
    }
};

window.closeFullScanner = () => {
    const overlay = document.getElementById('qr-fullscreen-scanner');
    const finalize = () => {
        window.__qrFs.instance = null;
        window.__qrFs.running = false;
        window.__qrFs.torchOn = false;
        if (overlay) overlay.classList.add('hidden');
        const input = document.getElementById('qr-fs-file-input');
        if (input) input.value = '';
    };
    const inst = window.__qrFs.instance;
    if (inst && window.__qrFs.running) {
        inst.stop().then(() => inst.clear()).catch(()=>{}).finally(finalize);
    } else {
        finalize();
    }
};

window.toggleQRTorch = () => {
    const inst = window.__qrFs.instance;
    const btn = document.getElementById('qr-fs-torch');
    if (!inst || !window.__qrFs.running) return;
    const next = !window.__qrFs.torchOn;
    // Ưu tiên API mới của html5-qrcode
    try {
        const caps = inst.getRunningTrackCameraCapabilities && inst.getRunningTrackCameraCapabilities();
        if (caps && caps.torchFeature && caps.torchFeature().isSupported()) {
            caps.torchFeature().apply(next).then(() => {
                window.__qrFs.torchOn = next;
                if (btn) btn.classList.toggle('active', next);
            }).catch(() => window.showCustomAlert('KHÔNG BẬT ĐƯỢC ĐÈN', 'Thiết bị hoặc trình duyệt không hỗ trợ đèn flash.'));
            return;
        }
    } catch(_) {}
    // Fallback: applyVideoConstraints
    try {
        inst.applyVideoConstraints({ advanced: [{ torch: next }] }).then(() => {
            window.__qrFs.torchOn = next;
            if (btn) btn.classList.toggle('active', next);
        }).catch(() => window.showCustomAlert('KHÔNG BẬT ĐƯỢC ĐÈN', 'Thiết bị hoặc trình duyệt không hỗ trợ đèn flash.'));
    } catch (e) {
        window.showCustomAlert('KHÔNG BẬT ĐƯỢC ĐÈN', 'Thiết bị hoặc trình duyệt không hỗ trợ đèn flash.');
    }
};

window.scanQRFromImage = (file) => {
    if (!file) return;
    // Dừng camera để dùng chung instance quét ảnh
    const useInstance = () => {
        let inst = window.__qrFs.instance;
        const doScan = () => {
            inst.scanFile(file, true)
                .then((decodedText) => window.__handleConnectQR(decodedText))
                .catch(() => {
                    window.showCustomAlert('KHÔNG ĐỌC ĐƯỢC', 'Ảnh không chứa mã QR hợp lệ. Hãy chọn ảnh rõ nét hơn.');
                    // Mở lại camera sau khi báo lỗi
                    window.closeFullScanner();
                    setTimeout(() => window.openFullScanner(), 200);
                });
        };
        if (inst && window.__qrFs.running) {
            inst.stop().then(() => { window.__qrFs.running = false; doScan(); }).catch(doScan);
        } else {
            if (!inst) {
                try { inst = new Html5Qrcode('qr-fs-reader', { verbose: false }); window.__qrFs.instance = inst; } catch(e) { return; }
            }
            doScan();
        }
    };
    useInstance();
};

window.loadMyProfileTab = () => {
    if(!window.session) return;
    window.db.ref('users/' + window.session.id).once('value').then(s => {
        const u = s.val() || {}; 
        document.getElementById('my-tab-name').innerText = u.name || window.session.name; 
        document.getElementById('my-tab-id').innerText = "ID: " + window.session.id.toUpperCase(); 
        document.getElementById('my-tab-avatar').src = u.avatar || window.session.avatar || 'https://cdn-icons-png.flaticon.com/512/149/149071.png';
        
        const bYear = document.getElementById('my-tab-birthyear');
        if(bYear) bYear.innerText = u.birthYear ? "🎂 Sinh năm: " + u.birthYear : "";
        
        const quoteEl = document.getElementById('my-tab-quote'); 
        if (quoteEl) {
            if (u.quote) { 
                quoteEl.innerHTML = "❝ " + window.escapeHTML(u.quote) + " ❞"; 
                quoteEl.classList.remove('hidden'); 
            } else { 
                quoteEl.classList.add('hidden'); 
            }
        }
        
        const bioEl = document.getElementById('my-tab-bio');
        if(bioEl) bioEl.innerHTML = window.escapeHTML(u.bio) || "Chưa có tiểu sử...";
        
        const cohortEl = document.getElementById('my-tab-cohort'); 
        if (cohortEl) {
            if (u.role === 'cuu_hs' && u.cohort) { 
                cohortEl.innerText = `🎓 ${u.cohort}`; 
                cohortEl.classList.remove('hidden'); 
            } else { 
                cohortEl.classList.add('hidden'); 
            }
        }
    });
};

window.openSelfEdit = () => { 
    window.db.ref('users/' + window.session.id).once('value').then(s => { 
        const u = s.val() || {}; 
        document.getElementById('self-birthyear').value = u.birthYear || ''; 
        document.getElementById('self-quote').value = u.quote || ''; 
        document.getElementById('self-bio').value = u.bio || ''; 
        window.toggleModal('user-profile-modal', false); 
        window.toggleModal('self-edit-modal', true); 
    }); 
};

window.saveSelfProfile = () => { 
    const by = document.getElementById('self-birthyear').value.trim(); 
    const quote = document.getElementById('self-quote').value.trim(); 
    const bio = document.getElementById('self-bio').value.trim(); 
    
    window.db.ref('users/' + window.session.id).update({ 
        birthYear: by, 
        quote: quote, 
        bio: bio 
    }).then(() => { 
        window.showCustomAlert("✅ Cập nhật hồ sơ thành công!"); 
        window.toggleModal('self-edit-modal', false); 
        window.loadMyProfileTab(); 
        if(typeof window.openUserProfile === 'function') window.openUserProfile(window.session.id);
    }); 
};
// ==========================================
// PHẦN 7: XEM HỒ SƠ & QUẢN LÝ BẠN BÈ
// ==========================================

window.openUserProfile = (uid) => {
    if (!uid) return;
    window.db.ref('users/' + uid).once('value').then(snap => {
        if (!snap.exists()) return window.showCustomAlert("❌ Không tìm thấy người dùng này!");
        const u = snap.val();
        if (u.role === 'admin' && window.session && !(window.session.role === 'admin' || window.session.role === 'ql' || window.session.role === 'gv')) return window.showCustomAlert("KHÔNG TÌM THẤY", "Người dùng không tồn tại.", "❓");
        
        document.getElementById('profile-name').innerText = u.name;
        document.getElementById('profile-id').innerText = "ID: " + uid.toUpperCase();
        document.getElementById('profile-avatar').src = u.avatar || 'https://cdn-icons-png.flaticon.com/512/149/149071.png';
        document.getElementById('profile-avatar').classList.remove('hidden');
        
        const bYear = document.getElementById('profile-birthyear');
        if(bYear) bYear.innerText = u.birthYear ? "🎂 Sinh năm: " + u.birthYear : "";

        const quoteEl = document.getElementById('profile-quote');
        if(u.quote) { 
            quoteEl.innerHTML = "❝ " + window.escapeHTML(u.quote) + " ❞"; 
            quoteEl.classList.remove('hidden'); 
        } else { 
            quoteEl.classList.add('hidden'); 
        }

        const bioEl = document.getElementById('profile-bio');
        bioEl.innerHTML = window.escapeHTML(u.bio) || "Người này khá bí ẩn, chưa viết tiểu sử...";
        const cohortEl = document.getElementById('profile-cohort');
        if (cohortEl) {
            if (u.role === 'cuu_hs' && u.cohort) { cohortEl.innerText = `🎓 ${u.cohort}`; cohortEl.classList.remove('hidden'); }
            else { cohortEl.classList.add('hidden'); }
        }

        const friendBtn = document.getElementById('profile-friend-btn');
        const chatBtn = document.getElementById('profile-chat-btn');
        const editBtn = document.getElementById('profile-self-edit-btn');

        friendBtn.classList.add('hidden');
        chatBtn.classList.add('hidden');
        editBtn.classList.add('hidden');

        if (uid === window.session.id) {
            editBtn.classList.remove('hidden');
        } else {
            window.db.ref(`friends/${window.session.id}/${uid}`).once('value').then(fSnap => {
                const status = fSnap.val();
                
                if (status === 'accepted') {
                    chatBtn.classList.remove('hidden');
                    chatBtn.onclick = () => { window.toggleModal('user-profile-modal', false); if(typeof window.openDirectChat === 'function') window.openDirectChat(uid); };
                    
                    // NÚT HỦY KẾT BẠN
                    friendBtn.innerHTML = "❌ HỦY KẾT BẠN";
                    friendBtn.style.background = "#dc3545"; // Nền đỏ
                    friendBtn.classList.remove('hidden');
                    friendBtn.onclick = () => window.unfriendUser(uid);

                } else if (status === 'pending') {
                    friendBtn.innerText = "⏳ ĐÃ GỬI LỜI MỜI";
                    friendBtn.style.background = "#888";
                    friendBtn.classList.remove('hidden');
                    friendBtn.onclick = null;
                } else if (status === 'requested') {
                    friendBtn.innerText = "✅ CHẤP NHẬN";
                    friendBtn.style.background = "#4CAF50";
                    friendBtn.classList.remove('hidden');
                    friendBtn.onclick = () => {
                        window.acceptFriend(uid);
                        window.toggleModal('user-profile-modal', false);
                    };
                } else {
                    friendBtn.innerText = "➕ KẾT BẠN";
                    friendBtn.style.background = "#1877F2";
                    friendBtn.classList.remove('hidden');
                    friendBtn.onclick = () => window.sendFriendRequest(uid);
                }
            });
        }
        window.toggleModal('user-profile-modal', true);
    });
};


window.sendFriendRequest = async (targetId) => {
    if (!window.session || !targetId || targetId === window.session.id) return;
    const me = window.session.id;
    try {
        const cur = await window.db.ref(`friends/${me}/${targetId}`).once('value');
        const st = cur.val();
        if (st === 'accepted') return;
        if (st === 'pending') return;
        if (st === 'requested') return window.acceptFriend(targetId); // Họ đã mời mình trước đó
        // Ghi phía mình trước ('pending'), rồi mới ghi phía họ ('requested') —
        // Firebase Rules kiểm tra chéo hai phía nên thứ tự này bắt buộc.
        await window.db.ref(`friends/${me}/${targetId}`).set('pending');
        try {
            await window.db.ref(`friends/${targetId}/${me}`).set('requested');
        } catch (e) {
            // Ghi phía kia thất bại -> thu hồi phía mình để không kẹt trạng thái 'pending'
            try { await window.db.ref(`friends/${me}/${targetId}`).remove(); } catch (_) {}
            throw e;
        }
        window.showCustomAlert("🚀 Đã gửi lời mời kết bạn thành công!");
        window.openUserProfile(targetId);
    } catch (e) {
        window.showCustomAlert("LỖI", (e && e.message) || "Không gửi được lời mời kết bạn!", "❌");
    }
};

window.loadFriendRequests = () => {
    if (window._friendReqRef) { try { window._friendReqRef.off(); } catch(e){} }
    window._friendReqRef = window.db.ref(`friends/${window.session.id}`);
    window._friendReqRef.on('value', async snap => {
        const data = snap.val() || {};
        let html = '';
        let count = 0;
        
        for (let uid in data) {
            if (data[uid] === 'requested') {
                // CÁCH MỚI: Nếu máy tải danh sách chậm, tự mò thẳng vào Database để lấy thông tin
                let u = window.allUsersMap ? window.allUsersMap[uid] : null;
                if (!u) {
                    const s = await window.db.ref('users/' + uid).once('value');
                    u = s.val();
                }
                
                // Nếu tìm mà vẫn không ra (bị Admin xóa thật) thì mới ẩn
                if (!u) continue; 

                count++;
                html += `<div class="card shadow-lux" style="display:flex; justify-content:space-between; align-items:center; padding:10px;">
                    <b>${window.escapeHTML(String(u.name || ''))}</b>
                    <div>
                        <button class="btn-royal" style="padding:5px 10px; background:#4CAF50; font-size:12px;" onclick="window.acceptFriend('${window.escapeHTML(window.jsStr(uid))}')">ĐỒNG Ý</button>
                        <button class="btn-royal" style="padding:5px 10px; background:#dc3545; font-size:12px;" onclick="window.rejectFriend('${window.escapeHTML(window.jsStr(uid))}')">XÓA</button>
                    </div>
                </div>`;
            }
        }
        
        const zone = document.getElementById('friend-requests-zone');
        const list = document.getElementById('friend-requests-list');
        if (count > 0) {
            zone.classList.remove('hidden');
            list.innerHTML = html;
        } else {
            zone.classList.add('hidden');
        }
        window.renderFriendList(data);
    });
};

window.acceptFriend = (uid) => {
    if (!window.session || !uid || uid === window.session.id) return;
    const updates = {};
    updates[`friends/${window.session.id}/${uid}`] = 'accepted';
    updates[`friends/${uid}/${window.session.id}`] = 'accepted';
    window.db.ref().update(updates)
        .then(() => window.showCustomAlert("🎉 Hai bạn đã trở thành bạn bè!"))
        .catch((e) => window.showCustomAlert("LỖI", (e && e.message) || "Không thể chấp nhận lời mời!", "❌"));
};

window.rejectFriend = (uid) => {
    if (!window.session || !uid || uid === window.session.id) return;
    window.showCustomConfirm("XÁC NHẬN", "Xác nhận xóa liên kết với người này?", () => {
        // Xoá cả 2 phía trong 1 lệnh update duy nhất (tránh lệch trạng thái khi mạng chập chờn)
        const updates = {};
        updates[`friends/${window.session.id}/${uid}`] = null;
        updates[`friends/${uid}/${window.session.id}`] = null;
        window.db.ref().update(updates).catch(() => {});
    });
};

window.renderFriendList = async (friendData) => {
    let html = '';
    let count = 0;
    
    for (let uid in friendData) {
        if (friendData[uid] === 'accepted') {
            // Tự động mò lấy tên nếu máy tải chậm
            let u = window.allUsersMap ? window.allUsersMap[uid] : null;
            if (!u) {
                const s = await window.db.ref('users/' + uid).once('value');
                u = s.val();
            }
            
            if (!u) continue; // Nếu bị Admin xóa thật thì mới ẩn

            count++;
            const avt = u.avatar || 'https://cdn-icons-png.flaticon.com/512/149/149071.png';
            
            // BẢN VÁ: Bọc window.escapeHTML(u.name)
            html += `<button class="tt-item" onclick="window.openUserProfile('${window.escapeHTML(window.jsStr(uid))}')">
                <div class="tt-avt-wrap"><img src="${window.escapeHTML(avt)}" class="tt-avt"></div>
                <div class="tt-info"><div class="tt-name">${window.escapeHTML(u.name)}</div><span class="tt-preview">ID: ${uid.toUpperCase()}</span></div>
                <div class="tt-action"><i class="fa-solid fa-chevron-right"></i></div>
            </button>`;
        }
    }
    
    const friendsListEl = document.getElementById('my-friends-list');
    if(friendsListEl) {
        friendsListEl.innerHTML = html || '<p style="text-align:center; color:#888; font-size:13px; margin-top:20px;">Chưa có bạn bè trong danh sách.</p>';
    }
    const badgeEl = document.getElementById('friend-count-badge');
    if(badgeEl) badgeEl.innerText = count;
};

window.unfriendUser = (uid) => {
    if (!window.session || !uid || uid === window.session.id) return;
    window.showCustomConfirm("HỦY KẾT BẠN", "Bạn có chắc chắn muốn hủy kết bạn với người này không?", () => {
        // Xóa liên kết từ cả 2 phía trên Firebase trong 1 lệnh update duy nhất
        const updates = {};
        updates[`friends/${window.session.id}/${uid}`] = null;
        updates[`friends/${uid}/${window.session.id}`] = null;
        window.db.ref().update(updates).catch(() => {});
        
        if(typeof window.showCustomAlert === 'function') {
            window.showCustomAlert("THÀNH CÔNG", "Đã đường ai nấy đi!", "✅");
        }
        window.toggleModal('user-profile-modal', false);
    });
};

// ==========================================
// PHẦN 8: QUẢN LÝ ĐIỂM SỐ & XUẤT EXCEL
// ==========================================

// TẢI BẢNG ĐIỂM TỔNG HỢP (DÀNH CHO ADMIN & GIÁO VIÊN)
window.loadMasterGrades = () => {
    if (!window.db || !window.session) return;
    if (window._gradesMasterRef) { try { window._gradesMasterRef.off(); } catch(e){} }
    window._gradesMasterRef = window.db.ref('grades');
    window._gradesMasterRef.on('value', sGrades => {
        const gradesData = sGrades.val() || {};
        window.db.ref('users').once('value').then(sUsers => {
            const usersData = sUsers.val() || {};
            let html = '';
            for (let id in usersData) {
                const u = usersData[id];
                // Chỉ hiển thị học sinh và cựu học sinh trong bảng điểm
                if (u.role !== 'hs' && u.role !== 'cuu_hs') continue;
                
                const g = gradesData[id] || {};
                const h1 = g.hk1 || { m:0, p:0, t:0, thi:0 };
                const h2 = g.hk2 || { m:0, p:0, t:0, thi:0 };
                
                const t1 = window.calcGPA(h1.m, h1.p, h1.t, h1.thi);
                const t2 = window.calcGPA(h2.m, h2.p, h2.t, h2.thi);
                const cn = window.calcYearly(t1, t2);

                // BẢN VÁ: Bọc window.escapeHTML(u.name) để chặn XSS
                const searchKey = window.escapeHTML((String(u.name || '') + ' ' + id).toLowerCase());
                html += `<tr class="grade-row" data-search="${searchKey}" onclick="window.openEditScore('${window.escapeHTML(window.jsStr(id))}', '${window.escapeHTML(window.jsStr(u.name))}')" style="cursor:pointer;">
                    <td class="sticky-col"><b>${window.escapeHTML(u.name)}</b><br><small>${window.escapeHTML(String(id).toUpperCase())}</small></td>
                    <td>${window.escapeHTML(String(h1.m))}</td><td>${window.escapeHTML(String(h1.p))}</td><td>${window.escapeHTML(String(h1.t))}</td><td>${window.escapeHTML(String(h1.thi))}</td><td class="g-tb">${window.escapeHTML(String(t1))}</td>
                    <td>${window.escapeHTML(String(h2.m))}</td><td>${window.escapeHTML(String(h2.p))}</td><td>${window.escapeHTML(String(h2.t))}</td><td>${window.escapeHTML(String(h2.thi))}</td><td class="g-tb">${window.escapeHTML(String(t2))}</td>
                    <td class="g-year">${window.escapeHTML(String(cn))}</td>
                </tr>`;
            }
            const body = document.getElementById('master-grade-body');
            if(body) {
                body.innerHTML = html || '<tr><td colspan="12" style="text-align:center; padding:20px;">Chưa có dữ liệu điểm học sinh</td></tr>';
                window.filterMasterGrades();
            }
        });
    });
};

// LỌC BẢNG ĐIỂM THEO TÊN HOẶC ID
window.filterMasterGrades = () => {
    const el = document.getElementById('grade-search');
    const q = (el && el.value ? el.value : '').trim().toLowerCase();
    document.querySelectorAll('#master-grade-body tr.grade-row').forEach(tr => {
        tr.style.display = (!q || (tr.dataset.search || '').indexOf(q) !== -1) ? '' : 'none';
    });
};

// MỞ CỬA SỔ SỬA ĐIỂM CHO TỪNG HỌC SINH
window.openEditScore = (id, name) => {
    // Chỉ Admin và Giáo viên mới có quyền sửa điểm
    if (!window.isAdminLevel() && window.session.role !== 'gv') return;
    
    const idInput = document.getElementById('score-u-id');
    const nameDisp = document.getElementById('score-u-name');
    if(idInput) idInput.value = id;
    if(nameDisp) nameDisp.innerText = name + " (" + id.toUpperCase() + ")";
    
    window.loadStudentScoreIntoModal();
    window.toggleModal('score-modal', true);
};

// ĐƯA DỮ LIỆU ĐIỂM TỪ FIREBASE VÀO CÁC Ô NHẬP LIỆU TRONG MODAL
window.loadStudentScoreIntoModal = () => {
    const id = document.getElementById('score-u-id').value;
    const term = document.getElementById('score-term').value;
    if(!id) return;

    window.db.ref(`grades/${id}/hk${term}`).once('value').then(s => {
        const d = s.val() || { m:0, p:0, t:0, thi:0, hk:'Tốt' };
        document.getElementById('score-m').value = d.m || 0;
        document.getElementById('score-15p').value = d.p || 0;
        document.getElementById('score-1t').value = d.t || 0;
        document.getElementById('score-thi').value = d.thi || 0;
        document.getElementById('score-conduct').value = d.hk || 'Tốt';
    });
};


// XUẤT TOÀN BỘ BẢNG ĐIỂM RA FILE EXCEL CHUẨN (.XLSX) - CHỈ LẤY TÊN
window.exportExcel = async () => {
    const table = document.querySelector('#tab-manage .master-table') || document.querySelector('.master-table');
    if (!table) return window.showCustomAlert("Không tìm thấy dữ liệu bảng điểm để xuất!");

    try {
        // Thư viện Excel chỉ tải khi thực sự xuất file (không chặn lúc mở app)
        await window.loadXlsx();
        // 1. Tạo một bản sao của bảng để không làm mất hiển thị ID trên web
        const cloneTable = table.cloneNode(true);

        // 2. Xóa sạch ID, chỉ giữ lại đúng Tên học sinh
        const rows = cloneTable.querySelectorAll('tbody tr');
        rows.forEach(row => {
            const tdFirst = row.querySelector('td:first-child');
            if (tdFirst) {
                // Rút trích thẻ chứa tên (thẻ <b>)
                const bTag = tdFirst.querySelector('b');
                
                // Lấy đúng cái tên, bỏ qua phần ID
                const nameOnly = bTag ? bTag.innerText : tdFirst.innerText.split('\n')[0]; 
                
                // Trả lại ô đó chỉ chứa mỗi tên sạch sẽ
                tdFirst.innerText = nameOnly;
            }
        });

        // 3. Xuất file bằng thư viện
        const workbook = XLSX.utils.table_to_book(cloneTable, { sheet: "Bảng Điểm" });
        const fileName = "Bang_Diem_Tong_Ket_" + window.getDateStr() + ".xlsx";
        XLSX.writeFile(workbook, fileName);

        if(typeof window.showCustomAlert === 'function') {
            window.showCustomAlert('THÀNH CÔNG', 'Đã xuất file Excel chỉ chứa Tên và Điểm!', '✅');
        }
    } catch (error) {
        if(typeof window.showCustomAlert === 'function') {
            window.showCustomAlert('LỖI', 'Không thể xuất file: ' + error.message, '❌');
        } else {
            alert('Lỗi xuất file: ' + error.message);
        }
    }
};

// ==========================================
// PHẦN 9: HỆ THỐNG CHAT & TẢI ẢNH (IMGBB)
// ==========================================

// ĐIỀU PHỐI CÁC KÊNH CHAT
window.openChatChannel = (type) => {
    // 1. Cập nhật màu sắc nút bấm
    const btnMap = { 'global': 'btn-chat-global', 'private': 'btn-chat-private' };
    for (let k in btnMap) {
        const btn = document.getElementById(btnMap[k]);
        if (btn) {
            btn.style.background = (k === type) ? 'var(--pink)' : 'var(--border)';
            btn.style.color = (k === type) ? 'white' : 'var(--text)';
        }
    }

    // 2. Ẩn tất cả các vùng và vùng giám sát
    const zones = ['chat-global-zone', 'chat-private-zone', 'admin-spy-zone'];
    zones.forEach(z => {
        const el = document.getElementById(z);
        if (el) el.classList.add('hidden');
    });

    // 3. Xử lý hiển thị từng Tab
    if (type === 'global') {
        const gZone = document.getElementById('chat-global-zone');
        if (gZone) {
            gZone.classList.remove('hidden');
            window.loadGlobalChat(); // Tải tin nhắn chung
        }
    } 
    else if (type === 'private') {
        const pZone = document.getElementById('chat-private-zone');
        if (pZone) {
            pZone.classList.remove('hidden');
            const hasConvo = !!window.currentPrivateConvo;
            
            // Nếu Boss ĐANG nhắn tin (Spying hoặc nhắn thật) thì hiện khung chat, không thì hiện danh sách
            const sView = document.getElementById('private-search-view');
            const cArea = document.getElementById('private-chat-area');
            if (sView && cArea) {
                sView.classList[hasConvo ? 'add' : 'remove']('hidden');
                cArea.classList[hasConvo ? 'remove' : 'add']('hidden');
            }

            // Nếu là Admin và KHÔNG nhắn tin dở, hiện vùng giám sát
            if (window.isBoss() && !hasConvo) {
                const spy = document.getElementById('admin-spy-zone');
                if (spy) spy.classList.remove('hidden');
                if (sView) sView.classList.add('hidden'); // Admin dùng Spy thay cho danh sách thường
            } else {
                window.renderRecentChats();
            }
        }
    } 
};

// TẢI DỮ LIỆU CHAT CHUNG
window.loadGlobalChat = () => {
    const box = document.getElementById('global-chat-box');
    const ind = document.getElementById('global-typing-indicator');
    if (window.currentChatRef) window.currentChatRef.off();
    if (window.typingRef) window.typingRef.off(); 
    if (box) box.innerHTML = ''; 

    const villageId = 'global_' + window.currentVillage; 
    const dbPath = 'chat/' + villageId;
    window.currentChatRef = window.db.ref(dbPath).limitToLast(30);

    // Xử lý khi có tin nhắn mới
    window.currentChatRef.on('child_added', snap => {
        const m = snap.val();
        // 🕵️ Bỏ qua thông báo & không xử lý gì cho tin từ admin nếu người xem không phải admin
        const _hideAdmin = window.session && !window.isBoss() && m && (m.id === 'admin' || (window.allUsersMapFull && window.allUsersMapFull[m.id] && window.allUsersMapFull[m.id].role === 'admin'));
        if (_hideAdmin) return;
        if (m.id !== window.session.id && typeof window.pushNoti === 'function') {
            window.pushNoti("💬 Làng: " + m.name, m.text);
        }
        const isAtBottom = box ? (box.scrollHeight - box.scrollTop - box.clientHeight) < 50 : false;
        if(box) box.insertAdjacentHTML('beforeend', window.renderMessage(m, window.session && m.id === window.session.id, snap.key, villageId, 'global'));
        if(box && (isAtBottom || m.id === window.session.id)) box.scrollTop = box.scrollHeight;
    });

    // BẢN VÁ: Cập nhật ngay lập tức khi thả biểu cảm
    window.currentChatRef.on('child_changed', snap => {
        const m = snap.val();
        const msgEl = document.getElementById(`msg-${snap.key}`);
        if (msgEl) {
            msgEl.outerHTML = window.renderMessage(m, window.session && m.id === window.session.id, snap.key, villageId, 'global');
        }
    });

    window.typingRef = window.db.ref(`typing/${villageId}/global`);
    window.typingRef.on('value', snap => {
        let t = [];
        snap.forEach(c => { if(window.session && c.key !== window.session.id) t.push(c.val()); });
        if(ind) {
            if(t.length > 0) { ind.innerText = `${t.join(', ')} đang gõ...`; ind.classList.remove('hidden'); } 
            else ind.classList.add('hidden');
        }
    });
};


window.sendGlobalChat = () => {
    const input = document.getElementById('global-chat-input');
    const txt = input.value.trim();
    if (!txt || !window.session) return;
    window.db.ref('chat/global_' + window.currentVillage).push({
        id: window.session.id,
        name: window.session.name,
        text: txt,
        time: firebase.database.ServerValue.TIMESTAMP
    });
    input.value = '';
    window.db.ref(`typing/global_${window.currentVillage}/global/${window.session.id}`).remove();
};
// BỔ SUNG VÀO PHẦN 9 TRONG script.js

window.sendPrivateChat = () => {
    const input = document.getElementById('private-chat-input');
    const txt = input.value.trim();
    
    if (!txt || !window.session || !window.currentPrivateConvo) return;

    const payload = {
        id: window.session.id,
        name: window.session.name,
        text: txt,
        time: firebase.database.ServerValue.TIMESTAMP
    };

    window.db.ref('chat/private/' + window.currentPrivateConvo).push(payload).then(() => {
        // VÁ LỖI: Dùng thuật toán tách mảng để lấy ID người nhận chuẩn xác
        const ids = window.currentPrivateConvo.split('_');
        const targetId = ids[0] === window.session.id ? ids[1] : ids[0];
        
        window.db.ref('unread/' + targetId + '/' + window.session.id).set(true);
        
        input.value = ''; 
        window.db.ref(`typing/private/${window.currentPrivateConvo}/${window.session.id}`).remove();
    });
};

// XỬ LÝ ẢNH TRONG CHAT
window.triggerChatImage = (type) => { 
    window.currentUploadType = type; 
    document.getElementById('chat-img-file').click(); 
};

window.uploadChatImage = async () => {
    const f = document.getElementById('chat-img-file').files[0];
    if(!f) return;
    window.showCustomAlert("⏳ Đang gửi ảnh...");
    const url = await window.uploadToImgBB(f);
    if(url) {
        const msgText = `[IMG]${url}[/IMG]`;
        const payload = { id: window.session.id, name: window.session.name, text: msgText, time: firebase.database.ServerValue.TIMESTAMP };
        
        if(window.currentUploadType === 'global') window.db.ref('chat/global_' + window.currentVillage).push(payload);
        else if (window.currentUploadType === 'private') {
            window.db.ref('chat/private/' + window.currentPrivateConvo).push(payload);
            const targetId = window.currentPrivateConvo.replace(window.session.id, '').replace('_', '');
            window.db.ref('unread/' + targetId + '/' + window.session.id).set(true);
        }
    } else {
        window.showCustomAlert("❌ Gửi ảnh thất bại! Vui lòng kiểm tra lại kết nối hoặc dung lượng file.");
    }
    document.getElementById('chat-img-file').value = '';
};

window.unsendMsg = (type, convoId, msgKey) => {
    // 1. Gọi giao diện xác nhận Xịn xò thay cho confirm()
    window.showCustomConfirm("THU HỒI TIN NHẮN", "Tin nhắn này sẽ bị thu hồi với mọi người. Bạn có chắc không?", () => {
        
        // Kiểm tra an toàn: Chưa đăng nhập thì cút
        if (!window.session || !window.session.id) {
            return window.showCustomAlert("LỖI", "Bạn chưa đăng nhập!", "❌");
        }

        let refPath = type.startsWith('global') ? `chat/${type}/${msgKey}` : `chat/${type}/${convoId}/${msgKey}`;
        
        // 2. Nâng cấp cốt lõi: Tải tin nhắn về để check xem ai là chủ trước khi cho phép xóa
        window.db.ref(refPath).once('value').then(snap => {
            const msgData = snap.val();
            
            if (!msgData) {
                return window.showCustomAlert("LỖI", "Tin nhắn không tồn tại hoặc đã bị xóa!", "⚠️");
            }

            // CHỐNG HACK: Chỉ cho phép người gửi hoặc Admin được quyền thu hồi
            if (msgData.id === window.session.id || window.isAdminLevel()) {
                
                // Nếu đúng chủ nhân -> Xóa!
                window.db.ref(refPath).update({ text: '[UNSENT]' }).catch(err => {
                    window.showCustomAlert("LỖI", "Không thể thu hồi: " + err.message, "❌");
                });

            } else {
                // Nếu sai chủ nhân (cố tình dùng F12) -> Bắt quả tang
                window.showCustomAlert("CẢNH BÁO", "Chơi bẩn à? Bạn không có quyền thu hồi tin nhắn của người khác đâu!", "🚨");
            }
        });
    });
};


window.onChatInput = (type) => {
    if (!window.session || !window.db) return;
    // SỬA LỖI LOGIC ẨN: Với chat chung, trước đây ghi vào 'typing/global/global/...'
    // trong khi loadGlobalChat lắng nghe tại 'typing/global_<làng>/global'
    // => chỉ báo "đang gõ..." của Chat Chung không bao giờ hiển thị.
    let typingPath;
    if (type === 'global') {
        typingPath = `typing/global_${window.currentVillage}/global/${window.session.id}`;
    } else {
        const cId = window.currentPrivateConvo;
        if (!cId) return;
        typingPath = `typing/${type}/${cId}/${window.session.id}`;
    }
    window.db.ref(typingPath).set(window.session.name);
    clearTimeout(window.typingTimeout);
    window.typingTimeout = setTimeout(() => window.db.ref(typingPath).remove(), 2000);
};
// ==========================================
// PHẦN 10: TIN NHẮN GẦN ĐÂY & ĐỌC LÉN
// ==========================================

// NÂNG CẤP: Danh sách trò chuyện gần đây (Real-time)
window.renderRecentChats = () => {
    if(!window.session || !window.allUsersMap) return;
    const rList = document.getElementById('recent-chat-list');
    const onlineZone = document.getElementById('tt-online-zone');
    if(!rList) return;

    // 1. Chèn Skeleton lúc chờ dữ liệu Firebase
    rList.innerHTML = `
        <div class="skeleton-box" style="height: 70px; width: 100%; margin-bottom: 5px; border-radius: 10px;"></div>
        <div class="skeleton-box" style="height: 70px; width: 100%; margin-bottom: 5px; border-radius: 10px;"></div>
        <div class="skeleton-box" style="height: 70px; width: 100%; margin-bottom: 5px; border-radius: 10px;"></div>
    `;

    // 2. Kéo dữ liệu bạn bè & hiển thị danh sách
    window.db.ref('friends/' + window.session.id).once('value', snap => {
        const friends = snap.val() || {};
        const buildList = (recents) => {
            let html = '';
            const seen = {};
            const pushItem = (uid) => {
                if (seen[uid]) return;
                seen[uid] = true;
                const u = window.allUsersMap[uid];
                if (!u) return;
                const targetUser = u;
                const dName = window.myNicknames?.[uid] || targetUser.name;
                const avt = targetUser.avatar || 'https://cdn-icons-png.flaticon.com/512/149/149071.png';
                const hasUnread = window.unreadData && window.unreadData[uid] ? '<span class="tt-badge anim-pulse">Mới</span>' : '';
                html += `<button class="tt-item" onclick="window.openDirectChat('${window.escapeHTML(window.jsStr(uid))}')">
                    <div class="tt-avt-wrap"><img src="${window.escapeHTML(avt)}" class="tt-avt"></div>
                    <div class="tt-info">
                        <div class="tt-name">${window.escapeHTML(dName)}</div>
                        <span class="tt-preview">ID: ${uid.toUpperCase()}</span>
                    </div>
                    <div class="tt-action">${hasUnread || '<i class="fa-solid fa-chevron-right"></i>'}</div>
                </button>`;
            };
            // Bạn đã kết bạn
            for (let uid in friends) {
                if (friends[uid] !== 'accepted') continue;
                // ẨN ADMIN: không hiện tài khoản admin với người thường
                if (!(window.isBoss() || window.session?.role === 'ql' || window.session?.role === 'gv') && uid === 'admin') continue;
                pushItem(uid);
            }
            // + Cuộc trò chuyện gần đây (kể cả chưa kết bạn) để mở lại cho nhanh
            for (let uid in recents) {
                if (uid === window.session.id) continue;
                if (!(window.isBoss() || window.session?.role === 'ql' || window.session?.role === 'gv') && uid === 'admin') continue;
                pushItem(uid);
            }
            rList.innerHTML = html || '<p style="text-align:center; color:#888; font-size:13px; margin-top:20px;">Chưa có ai trong danh bạ.</p>';
        };
        window.db.ref('recent_chats/' + window.session.id).once('value', rsnap => {
            buildList((rsnap && rsnap.val()) || {});
        }, () => buildList({}));
    });
};

// Tìm hàm openDirectChat trong script.js và thêm dòng switchTab
window.openDirectChat = (uid) => {
    // 🕵️ ẨN ADMIN với học sinh: hs/cuu_hs không mở chat trực tiếp với admin; gv/ql/admin được.
    if (uid === 'admin' && window.session?.role !== 'admin' && window.session?.role !== 'ql' && window.session?.role !== 'gv') {
        return window.showCustomAlert && window.showCustomAlert("KHÔNG TÌM THẤY", "Người dùng không tồn tại.", "❓");
    }
    // Tự động chuyển sang tab chat trước khi mở cuộc hội thoại
    window.switchTab('chat'); 
    
    window.db.ref('users/'+uid).once('value').then(s => {
        const u = s.val();
        if (!u || (u.role === 'admin' && window.session?.role !== 'admin' && window.session?.role !== 'ql' && window.session?.role !== 'gv')) {
            return window.showCustomAlert && window.showCustomAlert("KHÔNG TÌM THẤY", "Người dùng không tồn tại.", "❓");
        }
        const tName = u.name;
        
        // Đảm bảo tab "RIÊNG" được chọn
        window.openChatChannel('private');
        window.checkAndStartPrivateChat(uid, tName, u.allowPrivate !== false);
    });
};
window.checkAndStartPrivateChat = async (targetId, targetName, allowPrivate) => {
    if (!allowPrivate && !window.isAdminLevel()) return window.showCustomAlert("🔕 Người này đã tắt nhận tin nhắn riêng!");
    
    document.getElementById('private-search-view').classList.add('hidden');
    document.getElementById('private-chat-area').classList.remove('hidden');
    document.getElementById('private-chat-input-zone').classList.remove('hidden');
    
    const dName = (window.myNicknames && window.myNicknames[targetId]) || targetName;
    document.getElementById('private-chat-title').innerHTML = `💬 ${window.escapeHTML(dName)} <span onclick="window.setNickname('${window.escapeHTML(window.jsStr(targetId))}', '${window.escapeHTML(window.jsStr(dName))}')" style="font-size:12px; cursor:pointer; color:var(--text-light); margin-left:5px;">✏️</span>`;
    
    if(typeof window.getConvoId === 'function') {
        window.currentPrivateConvo = window.getConvoId(window.session.id, targetId);
    } else {
        window.currentPrivateConvo = [window.session.id, targetId].sort().join('_');
    }
    
    window.db.ref('unread/' + window.session.id + '/' + targetId).remove();
    // Ghi danh sách người tham gia TRƯỚC khi mở luồng đọc chat/private
    // (Firebase Rules chỉ cho đúng 2 người này đọc/ghi cuộc trò chuyện).
    try { await window.db.ref('chat_participants/' + window.currentPrivateConvo).set({ a: window.session.id, b: targetId }); } catch (e) { console.warn('[chat] participants:', e && e.message); }
    window.db.ref('chat_streaks/' + window.currentPrivateConvo).set(true);
    // Ghi chỉ mục "trò chuyện gần đây" để danh sách RIÊNG mở lại được (không chặn nếu lỗi)
    try {
        window.db.ref('recent_chats/' + window.session.id + '/' + targetId).set(true).catch(() => {});
        window.db.ref('recent_chats/' + targetId + '/' + window.session.id).set(true).catch(() => {});
    } catch (e) { /* bỏ qua */ }

    const box = document.getElementById('private-chat-box');
    if(box) box.innerHTML = '<div style="text-align:center;color:#888;margin-top:20px;">Hãy gửi lời chào! 👋</div>';

    if (window.currentChatRef) window.currentChatRef.off();
    window.currentChatRef = window.db.ref('chat/private/' + window.currentPrivateConvo).limitToLast(30);
    
    let isFirstLoad = true;
    
    window.currentChatRef.on('child_added', snap => {
        if (isFirstLoad && box) { box.innerHTML = ''; isFirstLoad = false; }
        const m = snap.val();
        const isAtBottom = box ? (box.scrollHeight - box.scrollTop - box.clientHeight) < 50 : false;
        if(box) box.insertAdjacentHTML('beforeend', window.renderMessage(m, m.id === window.session.id, snap.key, 'private', window.currentPrivateConvo));
        if(box && (isAtBottom || m.id === window.session.id)) box.scrollTop = box.scrollHeight;
    });

    window.currentChatRef.on('child_changed', snap => {
        const m = snap.val();
        const msgEl = document.getElementById(`msg-${snap.key}`);
        if (msgEl) {
            msgEl.outerHTML = window.renderMessage(m, m.id === window.session.id, snap.key, 'private', window.currentPrivateConvo);
        }
    });
};


window.closePrivateChat = () => {
    document.getElementById('private-chat-area').classList.add('hidden');
    document.getElementById('private-search-view').classList.remove('hidden');
    const spyZone = document.getElementById('admin-spy-zone');
    if(spyZone) spyZone.classList.add('hidden');
    if (window.currentChatRef) window.currentChatRef.off();
    window.currentPrivateConvo = "";
    window.isSpying = false;
};

// TÍNH NĂNG ĐỌC LÉN (ADMIN SPY)
window.loadAdminSpy = () => {
    if (!window.session || !window.isAdminLevel()) return;
    window.db.ref('chat_streaks').on('value', snap => {
        let html = '';
        snap.forEach(child => {
            const convoId = child.key;
            if(convoId.includes('_')) {
                const ids = convoId.split('_');
                const n1 = window.allUsersMap?.[ids[0]]?.name || ids[0];
                const n2 = window.allUsersMap?.[ids[1]]?.name || ids[1];
                html += `<div class="spy-convo-item card shadow-lux" style="padding:15px; cursor:pointer; margin-bottom:10px; border-left:4px solid #dc3545;" onclick="window.spyPrivateChat('${window.escapeHTML(window.jsStr(ids[0]))}', '${window.escapeHTML(window.jsStr(ids[1]))}')">
                    <div style="font-weight:bold; color:var(--pink);">${n1} 💬 ${n2}</div>
                    <div style="font-size:11px; color:#888;">ID: ${ids[0]} & ${ids[1]}</div>
                </div>`;
            }
        });
        const list = document.getElementById('admin-convo-list');
        if(list) list.innerHTML = html || '<p style="text-align:center;color:#888;">Chưa có dữ liệu hội thoại.</p>';
    });
};

window.spyPrivateChat = (id1, id2) => {
    let convoId = '';
    if(typeof window.getConvoId === 'function') convoId = window.getConvoId(id1, id2);
    else convoId = [id1, id2].sort().join('_');
    
    window.isSpying = true;
    document.getElementById('admin-spy-zone').classList.add('hidden');
    document.getElementById('private-chat-area').classList.remove('hidden');
    document.getElementById('private-chat-input-zone').classList.add('hidden'); 
    document.getElementById('private-chat-title').innerText = "🕵️ Đọc lén: " + id1.toUpperCase() + " & " + id2.toUpperCase();
    
    if (window.currentChatRef) window.currentChatRef.off();
    window.currentChatRef = window.db.ref('chat/private/' + convoId);
    window.currentChatRef.on('value', snap => {
        let html = '';
        snap.forEach(child => {
            const m = child.val();
            html += window.renderMessage(m, m.id === id1, child.key, 'private', convoId);
        });
        const box = document.getElementById('private-chat-box');
        if(box) {
            box.innerHTML = html || '<div style="text-align:center;color:#888;margin-top:20px;">Trống!</div>';
            setTimeout(() => { box.scrollTop = box.scrollHeight; }, 100);
        }
    });
};

// ==========================================
// PHẦN 11: BẢO TRÌ HỆ THỐNG
// ==========================================

// CHỨC NĂNG BẢO TRÌ HỆ THỐNG
window.updateMaintenanceUI = () => {
    const mScreen = document.getElementById('maintenance-screen');
    if (!mScreen) return;
    
    // Nếu đang bảo trì, và chưa vượt rào thành công, thì hiện màn hình bảo trì
    if (window.isMaintenance && !window.maintenanceBypass) {
        mScreen.classList.remove('hidden');
    } else {
        mScreen.classList.add('hidden');
    }
};

window.revealMaintenancePin = () => { 
    const pinZone = document.getElementById('maintenance-pin-zone');
    if(pinZone) pinZone.classList.toggle('hidden'); 
};

window.verifyMaintenancePin = () => {
    const pinInput = document.getElementById('maintenance-pin-input');
    const pin = pinInput ? pinInput.value : '';
    if (!pin) return window.showCustomAlert('THIẾU PIN', 'Vui lòng nhập PIN hoặc mật khẩu admin.', '⚠️');

    const open = () => {
        window.maintenanceBypass = true;
        window.updateMaintenanceUI();
        window.showCustomAlert('CHẾ ĐỘ BOSS', 'Đã mở khóa lối vào thành công!', '🔓');
    };

    // Gọi trực tiếp lên Firebase để kiểm tra, không lưu trữ ở Client
    window.getAdminPin().then(realPin => {
        if (realPin && pin === realPin) return open();
        // Dự phòng khi chưa đọc được PIN (vd: rules chặn secrets/ lúc chưa đăng nhập):
        // chấp nhận luôn MẬT KHẨU ĐĂNG NHẬP ADMIN để Boss không bị tự khoá ngoài.
        const app2 = firebase.apps.length > 1 ? firebase.app('App2') : firebase.initializeApp(firebase.app().options, 'App2');
        app2.auth().signInWithEmailAndPassword('admin@kimminlai.com', pin)
            .then(() => { try { app2.auth().signOut(); } catch (e) {} open(); })
            .catch(() => window.showCustomAlert('TRUY CẬP BỊ CHẶN', 'Sai mã PIN! Vui lòng thử lại.', '❌'));
    }).catch(err => {
        window.showCustomAlert('LỖI KẾT NỐI', 'Không thể xác thực với máy chủ!', '🚨');
    });
};


// Validate + nén/resize ảnh trước khi gửi lên cổng (dùng chung cho chat & avatar)
window.__prepareImageForUpload = async (file) => {
    if (!file) { window.showCustomAlert('THIẾU FILE', 'Chưa chọn ảnh để tải lên.', '⚠️'); return null; }
    if (!file.type || !file.type.startsWith('image/')) {
        window.showCustomAlert('SAI ĐỊNH DẠNG', 'Chỉ hỗ trợ file ảnh (jpg, png, gif, webp).', '⚠️');
        return null;
    }
    let uploadFile = file;
    // ẢNH CHỤP ĐIỆN THOẠI thường >8MB hoặc HEIC → nén xuống tối đa 1600px
    try {
        const bmp = await createImageBitmap(file).catch(() => null);
        if (bmp) {
            const maxSide = 1600;
            const scale = Math.min(1, maxSide / Math.max(bmp.width || 1, bmp.height || 1));
            if (scale < 1 || file.size > 1500000) {
                const cnv = document.createElement('canvas');
                cnv.width = Math.max(1, Math.round(bmp.width * scale));
                cnv.height = Math.max(1, Math.round(bmp.height * scale));
                const cx = cnv.getContext('2d');
                cx.fillStyle = '#ffffff';
                cx.fillRect(0, 0, cnv.width, cnv.height);
                cx.drawImage(bmp, 0, 0, cnv.width, cnv.height);
                const blob = await new Promise(r => cnv.toBlob(r, 'image/jpeg', 0.82));
                if (blob && blob.size < file.size) uploadFile = new File([blob], 'anh-chat.jpg', { type: 'image/jpeg' });
            }
            if (bmp.close) bmp.close();
        } else if (/heic|heif/i.test(file.type || '') || /\.(heic|heif)$/i.test(file.name || '')) {
            window.showCustomAlert('ẢNH HEIC', 'Máy này chưa đọc được ảnh HEIC của iPhone. Bạn chụp bằng camera chọn định dạng JPG, hoặc chụp màn hình lại rồi gửi nhé!', '⚠️');
            return null;
        }
    } catch (e) { /* giữ file gốc */ }
    const MAX_MB = 8;
    if (uploadFile.size > MAX_MB * 1024 * 1024) {
        window.showCustomAlert('ẢNH QUÁ NẶNG', 'Kích thước tối đa là ' + MAX_MB + 'MB. Vui lòng chọn ảnh nhỏ hơn.', '⚠️');
        return null;
    }
    return uploadFile;
};

// CÔNG CỤ TẢI ẢNH (avatar / cấp ảnh / giao diện) QUA CỔNG MÁY CHỦ
window.uploadToImgBB = async (file) => {
    const uploadFile = await window.__prepareImageForUpload(file);
    if (!uploadFile) return null;
    try {
        const gw = await window.getImageGatewayUrl();
        if (!gw) {
            window.showCustomAlert('TẠM CHƯA GỬI ĐƯỢC ẢNH', 'Vui lòng thử lại sau hoặc báo quản trị viên.', '⚠️');
            return null;
        }
        const user = firebase.auth().currentUser;
        if (!user) throw new Error('Phiên đăng nhập đã hết hạn, hãy đăng nhập lại!');
        const idToken = await user.getIdToken();
        const formData = new FormData();
        formData.append('image', uploadFile);
        formData.append('idToken', idToken);
        formData.append('purpose', 'avatar');
        const res = await fetch(gw + '/upload', { method: 'POST', body: formData });
        const out = await res.json().catch(() => ({}));
        if (res.ok && out.ok && out.url) return out.url;
        window.showCustomAlert('ẢNH KHÔNG HỢP LỆ', 'Vui lòng chọn ảnh khác hoặc thử lại sau.', '❌');
        return null;
    } catch (e) {
        console.warn('[upload]', e);
        window.showCustomAlert('TẢI ẢNH LỖI', 'Không tải được ảnh, kiểm tra mạng rồi thử lại.', '❌');
        return null;
    }
};

// ADMIN CẤP ẢNH ĐẠI DIỆN CHO HỌC SINH
window.grantAvatar = async () => {
    const targetIdInput = document.getElementById('avatar-target-id');
    const targetId = targetIdInput ? targetIdInput.value.trim().toLowerCase() : '';
    
    if (!targetId || !window.tempGrantFile) return window.showCustomAlert("⚠️ Thiếu ID hoặc chưa chọn ảnh!");

    // BƯỚC 1: Kiểm tra xem ID này có thực sự tồn tại không
    window.db.ref('users/' + targetId).once('value').then(async (snap) => {
        if (!snap.exists()) {
            return window.showCustomAlert("❌ LỖI: ID '" + targetId + "' không tồn tại. Không thể cấp ảnh!");
        }

        window.showCustomAlert("⏳ Đang đồng bộ ảnh lên hệ thống...");
        const url = await window.uploadToImgBB(window.tempGrantFile);
        
        if (url) {
            // BƯỚC 2: Cập nhật ảnh vào đúng tài khoản
            window.db.ref('users/' + targetId).update({ avatar: url }).then(() => {
                window.showCustomAlert("✅ Đã cấp ảnh thành công cho " + snap.val().name + "!");
                document.getElementById('grant-preview-img').classList.add('hidden');
                targetIdInput.value = '';
                window.tempGrantFile = null;
            });
        } else {
            window.showCustomAlert("❌ Lỗi tải ảnh lên ImgBB!");
        }
    });
};

// ==========================================
// PHẦN 12: QUẢN LÝ NGƯỜI DÙNG, THEO DÕI & KHỞI CHẠY
// ==========================================

// 1. TẢI VÀ QUẢN LÝ DANH SÁCH TÀI KHOẢN
window.loadUsers = () => {
    if (!window.db) return;
    // VÁ RÒ RỈ LISTENER: detach listener cũ trước khi gắn mới
    if (window._usersRef) { try { window._usersRef.off(); } catch(e){} }
    if (window._userPassRef) { try { window._userPassRef.off(); } catch(e){} }
    window._usersRef = window.db.ref('users');
    window._usersRef.on('value', s => {
        const dRaw = s.val() || {}; 
        // 🕵️ ẨN ADMIN với HỌC SINH: hs/cuu_hs không nhìn thấy tài khoản admin trong danh sách.
        // Giáo viên & quản lý vẫn thấy admin (để nhắn riêng với admin khi cần).
        let d;
        const _seeAdmin = window.session && (window.session.role === 'admin' || window.session.role === 'ql' || window.session.role === 'gv');
        if (_seeAdmin) {
            d = dRaw;
        } else {
            d = {};
            for (const _uid in dRaw) {
                if (_uid === 'admin') continue;
                if (dRaw[_uid] && dRaw[_uid].role === 'admin') continue;
                d[_uid] = dRaw[_uid];
            }
        }
        window.allUsersMap = d; 
        window.allUsersMapFull = dRaw; // admin dùng khi cần dữ liệu gốc
        
        const renderTable = (pMap) => {
            let h = '', g = '', spyOptions = '<option value="">-- Chọn tài khoản --</option>'; 
            for (let i in d) {
                if (i === 'admin') continue; 
                const u = d[i];
                const passDisplay = (pMap[i] && (window.isAdminLevel() || (window.session.role === 'gv' && u.role === 'hs'))) ? pMap[i].pass : '***';
                const lockBadge = u.isLocked ? '<span style="background:#FF9800;color:white;font-size:10px;padding:2px 5px;border-radius:5px;margin-left:5px;">ĐÃ KHÓA</span>' : '';
                const avt = u.avatar || 'https://cdn-icons-png.flaticon.com/512/149/149071.png';
                
                const rw = `<tr onclick="window.openUserActionMenu('${window.escapeHTML(window.jsStr(i))}','${window.escapeHTML(window.jsStr(u.name))}','${window.escapeHTML(window.jsStr(passDisplay))}',${u.isLocked || false}, '${window.escapeHTML(window.jsStr(u.role))}')" style="cursor:pointer;">
                    <td style="text-align:left; display:flex; align-items:center; gap:10px;">
                        <img src="${window.escapeHTML(avt)}" style="width:36px; height:36px; border-radius:50%; object-fit:cover; border:1px solid var(--border);">
                        <div><b style="color:var(--pink);">${window.escapeHTML(u.name)}</b> ${lockBadge}<br><small style="color:var(--text-light); font-weight:bold;">ID: ${i.toUpperCase()}</small></div>
                    </td>
                    <td>${passDisplay}</td>
                    <td style="text-align:right;"><i class="fas fa-ellipsis-v" style="color:var(--pink); padding:10px;"></i></td>
                </tr>`;
                
                if (u.role === 'gv' || u.role === 'ql') g += rw; else h += rw; 
                spyOptions += `<option value="${i}">${window.escapeHTML(u.name)} (${i})</option>`;
            }
            const gvList = document.getElementById('list-gv');
            const hsList = document.getElementById('list-hs');
            if(gvList) gvList.innerHTML = g || '<tr><td colspan="3" style="text-align:center;">Chưa có giáo viên</td></tr>'; 
            if(hsList) hsList.innerHTML = h || '<tr><td colspan="3" style="text-align:center;">Chưa có học sinh</td></tr>';
        };
        
        if (window.session && (window.isAdminLevel() || window.session.role === 'gv')) { 
            window._userPassRef = window.db.ref('user_passwords'); window._userPassRef.on('value', pSnap => { renderTable(pSnap.val() || {}); }); 
        } else { 
            renderTable({}); 
        }
    }); 
}; 

// CÁC HÀM THAO TÁC TÀI KHOẢN (TẠO, SỬA, XÓA, KHÓA)
window.createNewUser = () => {
    const id = document.getElementById('new-id').value.toLowerCase().trim(); 
    const n = document.getElementById('new-name').value.trim(); 
    const p = document.getElementById('new-pass').value.trim(); 
    let r = document.getElementById('new-role').value;

    if (window.session && window.session.role === 'gv') r = 'hs'; 
    if (!id || !n || !p) return window.showCustomAlert("Điền đủ thông tin!");
    if (p.length < 6) return window.showCustomAlert("Mật khẩu phải từ 6 ký tự!");
    
    window.db.ref('users/' + id).once('value').then(snap => {
        if (snap.exists()) { 
            window.showCustomAlert("❌ LỖI: ID '" + id + "' đã có người sử dụng!"); 
        } else {
            const app2 = firebase.apps.length > 1 ? firebase.app('App2') : firebase.initializeApp(firebase.app().options, 'App2');
            app2.auth().createUserWithEmailAndPassword(id + '@kimminlai.com', p).then(() => {
                app2.auth().signOut(); 
                window.db.ref('users/' + id).set({ name: n, role: r, isLocked: false, allowPrivate: true }).then(() => { 
                    window.db.ref('user_passwords/' + id).set({ pass: p });
                    if(typeof window.showCustomAlert === 'function') window.showCustomAlert('THÀNH CÔNG', 'Đã tạo tài khoản ' + n + '!', '✅'); 
                    else window.showCustomAlert("Tạo thành công!");
                    document.getElementById('new-id').value = ''; document.getElementById('new-name').value = ''; document.getElementById('new-pass').value = ''; 
                });
            }).catch(e => window.showCustomAlert("❌ Lỗi: " + e.message));
        }
    });
};

window.searchStudent = () => { 
    const filter = document.getElementById('search-user').value.toLowerCase(); 
    const rows = document.querySelectorAll('#list-hs tr, #list-gv tr'); 
    rows.forEach(row => { row.style.display = row.innerText.toLowerCase().includes(filter) ? '' : 'none'; }); 
};

// CẬP NHẬT PHÂN QUYỀN: GV KHÓA/SỬA ĐƯỢC HS - KHÔNG ĐƯỢC XÓA - KHÔNG ĐỤNG ĐỒNG NGHIỆP
// CẬP NHẬT PHÂN QUYỀN VÀ NÂNG CẤP GIAO DIỆN MENU (BẢN BỌC THÉP CHỐNG LỖI)
window.openUserActionMenu = (id, name, pass, isLocked, targetRole) => {
    // 1. CHỐT CHẶN BẢO MẬT: Khách không mời hoặc Học sinh thì cấm tiệt
    if (!window.session || window.session.role === 'hs') {
        return window.showCustomAlert('LỖI QUYỀN', 'Bạn không có quyền mở menu này!', '🚫');
    }

    const isGv = window.session.role === 'gv';
    const isAdmin = window.isAdminLevel();
    const isTargetQl = (targetRole === 'ql');
    
    // 2. LOGIC THÔNG MINH HƠN: GV không đụng Admin, không đụng GV khác
    const isTargetBoss = (id === 'admin' || targetRole === 'admin');
    const isTargetGv = (targetRole === 'gv');

    if (!window.isBoss() && isTargetBoss) {
        return window.showCustomAlert('LỖI QUYỀN', 'Không thể thao tác với tài khoản này!', '🚫');
    }
    if (isGv && (isTargetBoss || isTargetGv || isTargetQl)) { 
        return window.showCustomAlert('🚫 BỊ CHẶN', 'Bạn không có quyền can thiệp đồng nghiệp hoặc Boss!', '⚠️'); 
    }

    // 3. TÌM PHẦN TỬ HTML (Và chống lỗi màn hình đỏ)
    const nameEl = document.getElementById('action-u-name');
    const editBtn = document.getElementById('btn-action-edit');
    const lockBtn = document.getElementById('btn-action-lock');
    const deleteBtn = document.getElementById('btn-action-delete');

    // Nếu thiếu mã HTML, báo lỗi lịch sự thay vì treo toàn bộ hệ thống
    if (!nameEl || !editBtn || !lockBtn || !deleteBtn) {
        return window.showCustomAlert('LỖI GIAO DIỆN', 'Thiếu khung HTML của Menu. Hãy kiểm tra lại file index.html!', '🚨');
    }

    // 4. UI XỊN XÒ HƠN: Thêm nhãn (Badge) nhận diện chức vụ
    let roleBadge = '';
    if (isTargetBoss) roleBadge = '<span style="background:#FF9800; color:white; padding:2px 8px; border-radius:10px; font-size:11px; vertical-align:middle;">BOSS</span>';
    else if (isTargetGv) roleBadge = '<span style="background:#1877F2; color:white; padding:2px 8px; border-radius:10px; font-size:11px; vertical-align:middle;">GIÁO VIÊN</span>';
    else roleBadge = '<span style="background:#4CAF50; color:white; padding:2px 8px; border-radius:10px; font-size:11px; vertical-align:middle;">HỌC SINH</span>';

    nameEl.innerHTML = `${roleBadge} ${window.escapeHTML(name)} <br><small style="color:var(--text-light); font-size:12px; margin-top:5px; display:inline-block;">(ID: ${window.escapeHTML(String(id).toUpperCase())})</small>`;
    
    // 5. NÚT SỬA:
    editBtn.style.display = 'block';
    editBtn.onclick = () => { 
        window.toggleModal('user-action-modal', false); 
        if(typeof window.openEditUser === 'function') window.openEditUser(id, name, pass); 
    };

    // 6. NÚT KHÓA: Đổi màu và đổ bóng mượt mà hơn
    if (isLocked) { 
        lockBtn.innerHTML = "🔓 Mở Khóa Tài Khoản"; 
        lockBtn.style.background = "#4CAF50"; 
        lockBtn.style.boxShadow = "0 5px 15px rgba(76, 175, 80, 0.3)";
    } else { 
        lockBtn.innerHTML = "🔒 Khóa Tài Khoản"; 
        lockBtn.style.background = "#FF9800"; 
        lockBtn.style.boxShadow = "0 5px 15px rgba(255, 152, 0, 0.3)";
    }
    lockBtn.onclick = () => { 
        window.toggleModal('user-action-modal', false); 
        if(typeof window.clickToggleLock === 'function') window.clickToggleLock(id, name, isLocked); 
    };

    // 7. NÚT XÓA: Ẩn/Hiện an toàn tuyệt đối
    if (isTargetBoss) {
        deleteBtn.style.display = 'none'; // Giấu luôn nút xóa nếu mục tiêu là Boss (Chống tự hủy)
    } else if (isGv) {
        deleteBtn.style.display = 'none'; // GV không có quyền xóa
    } else if (window.isBoss()) {
        deleteBtn.style.display = 'block';
        deleteBtn.onclick = () => { 
            window.toggleModal('user-action-modal', false); 
            if(typeof window.clickDelete === 'function') window.clickDelete(id, name); 
        };
    }

    // Mở menu
    window.toggleModal('user-action-modal', true);
};

window.clickToggleLock = (i, n, l) => { 
    // 1. Chốt chặn quyền: Phải là Admin hoặc Giáo viên
    if (!window.session || (!window.isAdminLevel() && window.session.role !== 'gv')) return window.showCustomAlert("LỖI BẢO MẬT", "Hành động bị từ chối!", "🚨");

    // 2. CHỐT CHẶN MỚI: Vuốt râu hùm à? Cấm đụng Boss
    if (i === 'admin') return window.showCustomAlert("CẢNH BÁO", "Không ai được phép khóa tài khoản Boss!", "⚠️");

    if (l) window.db.ref('users/' + i).update({ isLocked: false, lockReason: null, lockedBy: null, lockedByName: null, lockedAt: null, appealSent: false, appealText: null, appealAt: null, appealTo: null, appealDecision: null, appealReviewBy: null, appealReviewByName: null, appealReviewAt: null }); 
    else { 
        document.getElementById('lock-u-id').value = i; 
        document.getElementById('lock-u-name').innerText = n; 
        document.getElementById('lock-reason-input').value = ""; 
        window.toggleModal('lock-reason-modal', true); 
    } 
};

window.confirmLockUser = () => { 
    // 1. Chốt chặn quyền: Phải là Admin hoặc Giáo viên
    if (!window.session || (!window.isAdminLevel() && window.session.role !== 'gv')) return window.showCustomAlert("LỖI BẢO MẬT", "Hành động bị từ chối!", "🚨");

    const id = document.getElementById('lock-u-id').value; 

    // 2. CHỐT CHẶN MỚI: Chặn mọi ý định khóa Boss qua API ngầm
    if (id === 'admin') return window.showCustomAlert("CẢNH BÁO", "Không thể khóa tài khoản tối cao!", "⚠️");

    const reason = document.getElementById('lock-reason-input').value.trim() || "Vi phạm nội quy"; 
    window.db.ref('users/' + id).update({ isLocked: true, lockReason: reason, lockedBy: (window.session && window.session.id) || null, lockedByName: (window.session && window.session.name) || null, lockedAt: firebase.database.ServerValue.TIMESTAMP, appealSent: false, appealText: null, appealAt: null, appealTo: null, appealDecision: null, appealReviewBy: null, appealReviewByName: null, appealReviewAt: null }).then(() => window.toggleModal('lock-reason-modal', false)); 
};

window.openEditUser = (i, n, p) => { 
    document.getElementById('edit-u-old-id').value = i; 
    document.getElementById('edit-u-old-pass').value = p; 
    document.getElementById('edit-u-name').innerText = n; 
    document.getElementById('edit-u-new-id').value = i; 
    document.getElementById('edit-u-pass').value = p; 
    window.toggleModal('edit-user-modal', true); 
};

window.saveUserEdit = () => { 
    const id = document.getElementById('edit-u-old-id').value; 
    const oldPass = document.getElementById('edit-u-old-pass').value; 
    const newPass = document.getElementById('edit-u-pass').value.trim(); 
    if (newPass.length < 6) return window.showCustomAlert("Mật khẩu mới quá ngắn!");
    
    const app2 = firebase.apps.length > 1 ? firebase.app('App2') : firebase.initializeApp(firebase.app().options, 'App2');
    app2.auth().signInWithEmailAndPassword(id + '@kimminlai.com', oldPass).then((userCred) => {
        userCred.user.updatePassword(newPass).then(() => { 
            app2.auth().signOut(); 
            window.db.ref('user_passwords/' + id).update({ pass: newPass }).then(() => { 
                window.showCustomAlert("✅ Đã đổi mật khẩu thành công!"); 
                window.toggleModal('edit-user-modal', false); 
            }); 
        }).catch(e => { app2.auth().signOut(); window.showCustomAlert("Lỗi: " + e.message); });
    }).catch(e => window.showCustomAlert("❌ Không thể đồng bộ! Mật khẩu cũ không khớp Firebase."));
};

window.clickDelete = (i, n) => { 
    document.getElementById('delete-u-id').value = i; 
    document.getElementById('delete-u-name').innerText = n; 
    document.getElementById('delete-reason-input').value = ""; 
    window.toggleModal('delete-reason-modal', true); 
};
window.confirmDeleteUser = async () => { 
    // 1. Chốt chặn quyền: Phải là Admin
    if (!window.session || !window.isAdminLevel()) return window.showCustomAlert("LỖI BẢO MẬT", "Hành động bị từ chối! Chỉ Boss mới có quyền thực hiện.", "🚨");

    const id = document.getElementById('delete-u-id').value; 

    // 2. CHỐT CHẶN MỚI: Tuyệt đối không được xóa Boss
    if (id === 'admin') return window.showCustomAlert("CẢNH BÁO", "Không thể xóa tài khoản tối cao của Boss!", "⚠️");

    const reason = document.getElementById('delete-reason-input').value.trim() || "Xóa bởi Admin"; 
    
    // 1. Hiển thị trạng thái đang xử lý trên nút
    const btnSubmit = document.querySelector('#delete-reason-modal .btn-royal');
    if (btnSubmit) { 
        btnSubmit.innerText = "ĐANG THI HÀNH ÁN..."; 
        btnSubmit.disabled = true; 
    }

    try {
        // 2. Ghi log lý do xóa vào node riêng
        await window.db.ref('deleted_logs/' + id).set({ 
            reason: reason, 
            time: window.now(),
            by: window.session.id 
        }); 
        
        // 3. Danh sách xóa lẻ từng mục (lách luật bảo mật an toàn)
        const targets = [
            'users/' + id,
            'user_passwords/' + id,
            'grades/' + id,
            'tracking/' + id,
            'friends/' + id
        ];

        const promises = targets.map(path => window.db.ref(path).remove());
        await Promise.all(promises);

        // 3.5. Dọn dữ liệu mồ côi ở các nhánh phụ (uid_map, unread, typing, ai_logs, biệt danh...)
        if (typeof window.cleanupUserOrphans === 'function') {
            await window.cleanupUserOrphans(id).catch(e => console.warn('[delete user] dọn rác:', e));
        }

        // 4. HIỆN THÔNG BÁO KHI THÀNH CÔNG
        window.showCustomAlert('THÀNH CÔNG', `Đã xóa tài khoản ${id.toUpperCase()} và lưu nhật ký xóa!`, '✅');
        window.toggleModal('delete-reason-modal', false); 

    } catch (err) {
        // 5. QUAN TRỌNG: Nếu có lỗi (bị chặn), nó sẽ hiện bảng đỏ báo ngay cho ông biết
        window.showCustomAlert("❌ LỖI KHÔNG THỂ XÓA", "Firebase chặn lệnh: " + err.message, "🚨");
    } finally {
        if (btnSubmit) { 
            btnSubmit.innerText = "XÓA VĨNH VIỄN 💣"; 
            btnSubmit.disabled = false; 
        }
    }
};
// =======================================================
// BỘ LÕI: TỰ ĐỘNG TẢI, LỌC VÀ HIỂN THỊ THÔNG BÁO THEO VAI TRÒ
// =======================================================
window.__annFilter = window.__annFilter || 'all';
window.setAnnouncementFilter = (f) => {
    window.__annFilter = f;
    document.querySelectorAll('.ann-chip').forEach(c => {
        const active = c.dataset.filter === f;
        c.classList.toggle('active', active);
        c.style.background = active ? 'var(--pink)' : 'var(--card)';
        c.style.color = active ? '#fff' : 'var(--text)';
    });
    if (typeof window.__renderAnnouncementsFromCache === 'function') {
        window.__renderAnnouncementsFromCache();
    }
};

window.loadAnnouncements = () => {
    const displayEl = document.getElementById('rules-display');
    if (!displayEl) return;
    if (!window.db) { console.warn("Firebase chưa sẵn sàng để tải thông báo!"); return; }

    // LÀM MỚI AN TOÀN: luôn gỡ listener cũ trước khi gắn listener mới,
    // tránh nhân đôi dữ liệu khi mở lại tab nhiều lần hoặc đăng nhập lại.
    if (window._annRef) { try { window._annRef.off(); } catch (e) {} window._annRef = null; }

    // Bảo đảm hàng nút lọc tồn tại phía trên #rules-display
    let chipBar = document.getElementById('ann-filter-bar');
    if (!chipBar) {
        chipBar = document.createElement('div');
        chipBar.id = 'ann-filter-bar';
        chipBar.style.cssText = 'display:flex;gap:6px;margin-bottom:10px;flex-wrap:wrap;';
        chipBar.innerHTML = `
          <button class="ann-chip active" data-filter="all"    onclick="window.setAnnouncementFilter('all')"    style="padding:6px 12px;border-radius:20px;border:1px solid var(--border);background:var(--pink);color:#fff;font-size:12px;font-weight:bold;cursor:pointer;">Tất cả</button>
          <button class="ann-chip"        data-filter="admin"  onclick="window.setAnnouncementFilter('admin')"  style="padding:6px 12px;border-radius:20px;border:1px solid var(--border);background:var(--card);font-size:12px;font-weight:bold;cursor:pointer;">👑 Từ Admin</button>
          <button class="ann-chip"        data-filter="gv"     onclick="window.setAnnouncementFilter('gv')"     style="padding:6px 12px;border-radius:20px;border:1px solid var(--border);background:var(--card);font-size:12px;font-weight:bold;cursor:pointer;">👨‍🏫 Từ Giáo viên</button>
          <button class="ann-chip"        data-filter="hs"     onclick="window.setAnnouncementFilter('hs')"     style="padding:6px 12px;border-radius:20px;border:1px solid var(--border);background:var(--card);font-size:12px;font-weight:bold;cursor:pointer;">🎓 Từ Học sinh</button>
          <button class="ann-chip"        data-filter="system" onclick="window.setAnnouncementFilter('system')" style="padding:6px 12px;border-radius:20px;border:1px solid var(--border);background:var(--card);font-size:12px;font-weight:bold;cursor:pointer;">⚙️ Hệ thống</button>
        `;
        displayEl.parentNode.insertBefore(chipBar, displayEl);
    }

    window._annRef = window.db.ref('announcements');
    window._annSessionId = window.session?.id || "";
    window._annRef.on('value', (snapshot) => {
        const data = snapshot.val() || {};
        const list = Object.keys(data).map(k => ({ id: k, ...data[k] }));
        list.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));

        window.__renderAnnouncementsFromCache = () => {
            // Đọc vai trò/ID ngay lúc vẽ -> không bao giờ dùng dữ liệu của phiên cũ
            const currentRole = window.session?.role || "hs";
            const currentUid  = window.session?.id || "";
            displayEl.innerHTML = "";
            const filt = window.__annFilter || 'all';
            let shown = 0;

            list.forEach(item => {
                const target = item.target || "all";

                // BỘ LỌC BẢO MẬT:
                //  - Admin xem hết.
                //  - Người khác chỉ xem thông báo cho 'all', đúng role của mình,
                //    hoặc gửi trực tiếp cho uid của mình (target === uid).
                if (currentRole !== 'admin'
                    && target !== 'all'
                    && target !== currentRole
                    && target !== currentUid) {
                    return;
                }

                // Phân loại nguồn gửi để lọc theo tab
                const senderRole = (item.senderRole || '').toLowerCase() || 'system';
                if (filt !== 'all' && senderRole !== filt) return;

                let targetBadge = '';
                if (target === 'all')          targetBadge = '<span style="background:rgba(0,123,255,0.1); color:#0d47a1; padding:2px 6px; border-radius:6px; font-size:11px; font-weight:bold;">🌐 Tất Cả</span>';
                else if (target === 'hs')      targetBadge = '<span style="background:rgba(40,167,69,0.1); color:#1b5e20; padding:2px 6px; border-radius:6px; font-size:11px; font-weight:bold;">🎓 Học Sinh</span>';
                else if (target === 'gv')      targetBadge = '<span style="background:rgba(255,193,7,0.15); color:#b78103; padding:2px 6px; border-radius:6px; font-size:11px; font-weight:bold;">👨‍🏫 Giáo Viên</span>';
                else if (target === 'ql')      targetBadge = '<span style="background:rgba(156,39,176,0.12); color:#7b1fa2; padding:2px 6px; border-radius:6px; font-size:11px; font-weight:bold;">🧑‍💼 Quản Lý</span>';
                else                           targetBadge = `<span style="background:rgba(233,30,99,0.12); color:#c2185b; padding:2px 6px; border-radius:6px; font-size:11px; font-weight:bold;">✉️ Riêng ${String(target).toUpperCase()}</span>`;

                let sourceBadge = '';
                if (senderRole === 'admin')      sourceBadge = '<span style="background:#673AB7;color:#fff;padding:2px 6px;border-radius:6px;font-size:11px;font-weight:bold;">👑 ADMIN</span>';
                else if (senderRole === 'gv')    sourceBadge = '<span style="background:#FF9800;color:#fff;padding:2px 6px;border-radius:6px;font-size:11px;font-weight:bold;">👨‍🏫 GV</span>';
                else if (senderRole === 'hs')    sourceBadge = '<span style="background:#4CAF50;color:#fff;padding:2px 6px;border-radius:6px;font-size:11px;font-weight:bold;">🎓 HS</span>';
                else                             sourceBadge = '<span style="background:#607D8B;color:#fff;padding:2px 6px;border-radius:6px;font-size:11px;font-weight:bold;">⚙️ SYS</span>';

                const date = new Date(item.timestamp || Date.now());
                const timeStr = `${String(date.getHours()).padStart(2,'0')}:${String(date.getMinutes()).padStart(2,'0')} - ${date.getDate()}/${date.getMonth()+1}`;

                const deleteBtn = (currentRole === 'admin' || currentRole === 'ql')
                    ? `<button onclick="window.deleteAnnouncement('${item.id}')" style="background:none; border:none; color:var(--pink); cursor:pointer; font-size:13px; padding:5px; margin-left:8px;" title="Xóa thông báo này"><i class="fas fa-trash-alt"></i></button>`
                    : '';

                let contentHtml = String(item.content || '').replace(/</g, '&lt;');

                displayEl.insertAdjacentHTML('beforeend', `
                    <div class="card" style="border:1px solid var(--border); padding:12px; border-radius:12px; background:var(--card); display:flex; flex-direction:column; gap:6px; position:relative;">
                        <div style="display:flex; justify-content:space-between; align-items:center; gap:6px; flex-wrap:wrap;">
                            <div style="display:flex; gap:6px; align-items:center; flex-wrap:wrap;">
                                ${sourceBadge}
                                <span style="font-weight:900; color:var(--pink); font-size:13px;">📣 ${window.escapeHTML(item.sender || "Ban Quản Trị")}</span>
                                ${targetBadge}
                            </div>
                            <div style="display:flex; align-items:center;">
                                <span style="font-size:11px; color:var(--text-light); font-weight:bold;">${timeStr}</span>
                                ${deleteBtn}
                            </div>
                        </div>
                        <div style="font-size:14px; color:var(--text); line-height:1.5; white-space:pre-line; word-break:break-word; margin-top:2px;">
                            ${contentHtml}
                        </div>
                    </div>`);
                shown++;
            });

            if (!shown) {
                displayEl.innerHTML = `<div style="text-align:center; color:var(--text-light); padding:30px; font-style:italic; font-size:13px;">📢 Không có thông báo phù hợp bộ lọc.</div>`;
            }
        };

        window.__renderAnnouncementsFromCache();
    });
};

// =======================================================
// HÀM XÓA THÔNG BÁO TRÊN FIREBASE (DÀNH CHO ADMIN)
// =======================================================
window.deleteAnnouncement = (id) => {
    if (window.session?.role !== 'admin') return;
    
    window.showCustomConfirm("GỠ THÔNG BÁO", "🚨 Bạn có chắc chắn muốn gỡ bỏ hoàn toàn thông báo này không?", () => {
        window.db.ref(`announcements/${id}`).remove()
            .then(() => {
                if (typeof window.showToast === 'function') window.showToast("🗑️ Đã gỡ thông báo thành công!");
            })
            .catch(err => {
                window.showCustomAlert("THẤT BẠI ❌", "Không thể xóa: " + err.message, "⚠️");
            });
    });
};


window.openSupportMaster = () => { window.showSupportStep('menu'); window.toggleModal('support-master-modal', true); };
window.showSupportStep = (step) => { 
    ['support-step-1', 'support-step-2', 'support-step-3'].forEach(s => {
        const el = document.getElementById(s);
        if(el) el.classList.add('hidden');
    });
    if(step === 'menu') document.getElementById('support-step-1').classList.remove('hidden');
    else if (step === 'em xin LẠI-id' || step === 'em xin LẠI mk') {
        document.getElementById('support-dynamic-title').innerText = step === 'em xin LẠI-id' ? "QUÊN ID" : "QUÊN MẬT KHẨU";
        document.getElementById('support-type-hidden').value = step;
        document.getElementById('support-step-2').classList.remove('hidden');
    } else if (step === 'check-status') document.getElementById('support-step-3').classList.remove('hidden');
};
// 3. Boss mở bảng trả lời tin nhắn (Đã nâng cấp UI xịn)
window.replySupport = (reqKey, reqName, secret) => {
    // Hiển thị tên người cần hỗ trợ lên bảng
    document.getElementById('reply-u-name').innerText = reqName;
    
    // Lưu ngầm thông tin để tí nữa gửi
    document.getElementById('reply-req-key').value = reqKey;
    document.getElementById('reply-secret').value = secret;
    
    // Xóa trắng ô nhập cũ (nếu có)
    document.getElementById('reply-reason-input').value = "";
    
    // Bật cái bảng xịn xò lên
    window.toggleModal('reply-support-modal', true);
};

// Hàm này chạy khi Boss bấm nút "GỬI PHẢN HỒI" trên bảng
window.confirmReplySupport = () => {
    // Lấy dữ liệu từ bảng
    const reqKey = document.getElementById('reply-req-key').value;
    const reqName = document.getElementById('reply-u-name').innerText;
    const secret = document.getElementById('reply-secret').value;
    const reasonBox = document.getElementById('reply-reason-input').value.trim();
    
    if (!reasonBox) {
        return window.showCustomAlert("⚠️ THIẾU THÔNG TIN", "Boss chưa gõ nội dung trả lời kìa!");
    }

    // Đổi chữ nút thành Đang gửi để chống click nhầm nhiều lần
    const btn = document.querySelector('#reply-support-modal .btn-royal');
    const oldText = btn.innerText;
    btn.innerText = "ĐANG GỬI...";
    btn.disabled = true;

    // Bắn dữ liệu lên Firebase
    window.db.ref('replies/' + Date.now()).set({ 
        name: reqName, 
        secret: secret, 
        msg: reasonBox 
    }).then(() => {
        window.db.ref('inbox/' + reqKey).remove(); // Xóa khỏi hộp thư chờ
        window.showCustomAlert("THÀNH CÔNG", "Đã gửi phản hồi cho " + reqName, "✅");
        window.toggleModal('reply-support-modal', false); // Tắt bảng
    }).catch(err => {
        window.showCustomAlert("LỖI", err.message, "❌");
    }).finally(() => {
        // Trả lại trạng thái cũ cho nút
        btn.innerText = oldText;
        btn.disabled = false;
    });
};
// 4. Học sinh tự tra cứu kết quả hỗ trợ (qua cổng bảo mật, không cần đăng nhập)
window.checkSupportReply = async () => {
    const n = document.getElementById('check-fullname').value.trim().toLowerCase();
    const s = document.getElementById('check-secret').value.trim();
    if (!n || !s) return window.showCustomAlert("LỖI", "Vui lòng nhập đủ Họ Tên và Mã bí mật!", "⚠️");
    const btn = document.querySelector('#support-step-3 .btn-royal');
    const oldText = btn ? btn.innerText : "XEM";
    if (btn) { btn.innerText = "ĐANG TÌM KIẾM..."; btn.disabled = true; }
    try {
        const gw = await window.getImageGatewayUrl();
        if (!gw) throw new Error('Chưa sẵn sàng');
        const res = await fetch(gw + '/support-lookup', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ name: n, secret: s })
        });
        const out = await res.json().catch(() => ({}));
        if (res.ok && out.ok) window.showCustomAlert("📩 PHẢN HỒI TỪ ANH QUÂN", out.msg || 'Đã có phản hồi.', "✅");
        else window.showCustomAlert("CHƯA CÓ KẾT QUẢ", out.error || "Boss chưa phản hồi hoặc bạn nhập sai thông tin!", "⏳");
    } catch (e) {
        window.showCustomAlert("LỖI KẾT NỐI", "Không thể kiểm tra phản hồi lúc này!", "❌");
    } finally {
        if (btn) { btn.innerText = oldText; btn.disabled = false; }
    }
};


// TIỆN ÍCH TẠO ID CUỘC TRÒ CHUYỆN BẢO ĐẢM
window.getConvoId = (id1, id2) => { return [id1, id2].sort().join('_'); };
// ==========================================
// BẢN VÁ: BỘ LỌC TÌM KIẾM CHO TRUNG TÂM GIÁM SÁT
// ==========================================
window.filterAdminSpy = (element) => {
    let filterText = '';
    // Hỗ trợ cả trường hợp HTML truyền this (element) hoặc tự tìm ô input
    if (element && element.value !== undefined) {
        filterText = element.value.toLowerCase();
    } else {
        const input = document.querySelector('#admin-spy-zone input');
        if (input) filterText = input.value.toLowerCase();
    }
    
    // Quét toàn bộ các cuộc hội thoại đang hiển thị
    const items = document.querySelectorAll('.spy-convo-item');
    items.forEach(item => {
        if (item.innerText.toLowerCase().includes(filterText)) {
            item.style.display = ''; // Hiện nếu khớp
        } else {
            item.style.display = 'none'; // Ẩn nếu không khớp
        }
    });
};

// ==========================================
// BẢN VÁ: HIỂN THỊ ẢNH XEM TRƯỚC KHI CẤP AVATAR
// ==========================================
window.previewGrantImg = (element) => {
    // Tìm thẻ input chứa file ảnh (hỗ trợ cả trường hợp HTML truyền thẳng this hoặc tự tìm)
    let fileInput = element;
    if (!fileInput || !fileInput.files) {
        // Tìm input ẩn thường được dùng cho tính năng này
        fileInput = document.getElementById('grant-file') || document.querySelector('input[type="file"][onchange*="previewGrantImg"]');
    }

    if (fileInput && fileInput.files && fileInput.files[0]) {
        // Lưu file vào biến tạm để hàm window.grantAvatar (ở Phần 11) có thể lấy và up lên ImgBB
        window.tempGrantFile = fileInput.files[0];
        
        // Đọc file và hiển thị lên màn hình
        const reader = new FileReader();
        reader.onload = function(e) {
            const preview = document.getElementById('grant-preview-img');
            if (preview) {
                preview.src = e.target.result;
                preview.style.display = 'block';
                preview.classList.remove('hidden');
            }
        };
        reader.readAsDataURL(fileInput.files[0]);
    }
};
// ==========================================
// BẢN VÁ: LẮNG NGHE TRẠNG THÁI BẢO TRÌ TỪ FIREBASE
// ==========================================
const initMaintenanceWatch = setInterval(() => {
    // Đợi đến khi Firebase được khởi tạo xong
    if (window.db) {
        clearInterval(initMaintenanceWatch); // Tắt bộ đếm
        
        // 1. (Bỏ) PIN không còn đọc sẵn lúc khởi động — chỉ đọc khi Boss thực sự mở khoá.
        //    Tránh lộ PIN và tránh lỗi quyền với tài khoản học sinh.
        
        // 2. Lắng nghe công tắc Bảo trì (True/False)
        window.db.ref('config/maintenance').on('value', s => {
            window.isMaintenance = s.val() === true;
            if (typeof window.updateMaintenanceUI === 'function') {
                window.updateMaintenanceUI();
            }
        });
        
        // 3. Lắng nghe lời nhắn bảo trì hiển thị cho học sinh
        window.db.ref('config/maintenanceMsg').on('value', s => {
            const disp = document.getElementById('maintenance-text-display');
            if(disp) disp.innerText = s.val() || "Hệ thống đang bảo trì. Vui lòng quay lại sau nhé!";
        });
    }
}, 500); // Mỗi nửa giây check 1 lần xem db đã sẵn sàng chưa
// ==========================================
// BẢN VÁ: HÀM HIỂN THỊ HỘP THOẠI THÔNG BÁO TÙY CHỈNH
// ==========================================
// Thay thế hàm showCustomAlert trong script.js
window.showCustomAlert = (title = '', message = '', icon = '') => {
    if (!message && !icon && title) { message = title; title = 'THÔNG BÁO'; }
    const titleEl = document.getElementById('custom-alert-title');
    const msgEl = document.getElementById('custom-alert-message');
    const iconEl = document.getElementById('custom-alert-icon');
    const modalBox = document.querySelector('#custom-alert-modal .modal-box');
    const btnOk = document.querySelector('#custom-alert-modal .btn-royal');
    
    // Dùng màu phụng vụ đang áp dụng để hộp thoại (kể cả báo lỗi) đồng bộ màu
    const pinkSystem = (getComputedStyle(document.documentElement).getPropertyValue('--pink') || '').trim() || '#ff4d94';
    
    // Gán giá trị (nếu không có thì để trống thay vì hiện undefined)
    if (titleEl) { 
        titleEl.innerText = title || ''; 
        titleEl.style.color = pinkSystem; 
    }
    if (msgEl) {
        msgEl.innerText = message || '';
        // Làm chữ nhỏ lại thêm 1 tí theo ý bạn
        msgEl.style.fontSize = "11px"; 
        msgEl.style.opacity = "0.8";
    }
    if (iconEl) iconEl.innerText = icon || '';
    
    if (modalBox) {
        modalBox.style.borderTop = `8px solid ${pinkSystem}`;
    }
    
    if (btnOk) {
        btnOk.style.background = pinkSystem;
        btnOk.innerText = "ĐÃ HIỂU 👍";
    }
    
    window.toggleModal('custom-alert-modal', true);
};
window.showCustomConfirm = (title, message, onConfirmCallback) => {
    const titleEl = document.getElementById('custom-confirm-title');
    const msgEl = document.getElementById('custom-confirm-message');
    const btnConfirm = document.getElementById('custom-confirm-btn');

    if (titleEl) titleEl.innerText = title;
    if (msgEl) msgEl.innerText = message;

    // Gán chức năng khi ông bấm ĐỒNG Ý thì nó chạy cái hàm callback truyền vào
    btnConfirm.onclick = () => {
        window.toggleModal('custom-confirm-modal', false);
        if (typeof onConfirmCallback === 'function') onConfirmCallback();
    };

    // Mở bảng lên
    window.toggleModal('custom-confirm-modal', true);
};


// ==========================================
// BẢN VÁ: HỆ THỐNG XÓA TRẮNG DỮ LIỆU (HARD RESET)
// ==========================================

// 1. Mở hộp thoại yêu cầu nhập mã PIN bảo mật
window.openClearDataAuth = () => {
    if (!window.isBoss()) return window.showCustomAlert('KHÔNG CÓ QUYỀN', 'Chỉ Boss mới được thực hiện thao tác này!', '🔒');
    document.getElementById('clear-pin-input').value = ""; // Xóa trắng ô nhập cũ
    window.toggleModal('clear-auth-modal', true);
};

// 2. Kiểm tra mã PIN Boss nhập vào
window.verifyClearPin = () => {
    if (!window.isBoss()) return window.showCustomAlert('KHÔNG CÓ QUYỀN', 'Chỉ Boss mới được thực hiện thao tác này!', '🔒');
    const pin = document.getElementById('clear-pin-input').value;
    
    window.getAdminPin().then(realPin => {
        if (pin === realPin) {
            window.toggleModal('clear-auth-modal', false);
            window.toggleModal('clear-confirm-modal', true); 
        } else {
            window.showCustomAlert("❌ Sai mã PIN bảo mật! Hành động bị từ chối.");
        }
    });
};


window.executeHardReset = async () => {
    // 1. Chốt chặn quyền: CHỈ BOSS (admin) — ql không được chạy lệnh xoá diện rộng
    if (!window.session || !(window.isBoss() || window.isDemoMode)) return window.showCustomAlert("LỖI BẢO MẬT", "Hành động bị từ chối! Chỉ Boss mới có quyền thực hiện.", "🚨");

    const btn = document.querySelector('#clear-confirm-modal .btn-royal');
    if(btn) { btn.innerText = "ĐANG QUÉT SẠCH..."; btn.disabled = true; }

    // Danh sách các mục cần xóa (chia nhỏ để tránh bị Firebase chặn quyền root).
    // QUAN TRỌNG: giữ lại 'users/admin', 'user_passwords/admin', 'uid_map' của admin và toàn bộ 'config'
    // (branding/PIN/ImgBB key) — xoá sạch cả admin sẽ tự khoá cửa app, không tài khoản nào vào được nữa.
    const nodes = [
        'grades', 'tracking', 'friends',
        'chat', 'chat_streaks', 'groups', 'inbox', 'replies',
        'announcements', 'deleted_logs', 'typing', 'unread',
        'grade_logs', 'lock_logs', 'attendance_data', 'attendance_weeks',
        'nicknames', 'payments', 'payment_history', 'ai_logs',
        'chat_participants', 'stranger_message_locks', 'recent_chats'
    ];

    try {
        const promises = nodes.map(node => window.db.ref(node).remove());
        // Xóa từng tài khoản TRỪ admin
        try {
            const us = (await window.db.ref('users').once('value')).val() || {};
            Object.keys(us).filter(k => k !== 'admin').forEach(k => promises.push(window.db.ref('users/' + k).remove()));
        } catch (e) { /* bỏ qua */ }
        try {
            const pw = (await window.db.ref('user_passwords').once('value')).val() || {};
            Object.keys(pw).filter(k => k !== 'admin').forEach(k => promises.push(window.db.ref('user_passwords/' + k).remove()));
        } catch (e) { /* bỏ qua */ }
        try {
            const um = (await window.db.ref('uid_map').once('value')).val() || {};
            Object.keys(um).filter(k => um[k] !== 'admin').forEach(k => promises.push(window.db.ref('uid_map/' + k).remove()));
        } catch (e) { /* bỏ qua */ }
        await Promise.all(promises);

        window.showCustomAlert("💥 THÀNH CÔNG", "Hệ thống đã được dọn dẹp! Tài khoản admin và cấu hình được giữ lại để không bị khoá app.", "✅");
        window.handleLogout();
    } catch (e) {
        window.showCustomAlert("❌ LỖI PHÂN QUYỀN", "Firebase chặn lệnh xóa diện rộng: " + e.message, "🚨");
        if(btn) { btn.innerText = "KÍCH HOẠT NÉM BOM 💥"; btn.disabled = false; }
    }
};


// ==========================================
// BẢN VÁ: HIỆN NÚT BẢO TRÌ & QUẢN LÝ DỮ LIỆU
// ==========================================

// 1. Ghi đè hàm chuyển tab để hiện vùng của Boss
const originalSwitchTab = window.switchTab;
window.switchTab = (id) => {
    originalSwitchTab(id);
    if (id === 'settings' && window.session && window.isAdminLevel()) {
        const secZone = document.getElementById('admin-security-zone');
        if (secZone) secZone.classList.remove('hidden'); // Mở khóa vùng bảo trì
        
        // Cập nhật trạng thái công tắc từ Firebase
        window.db.ref('config/maintenance').once('value').then(s => {
            const toggle = document.getElementById('maintenance-toggle');
            if (toggle) toggle.checked = (s.val() === true);
        });
    }
};

// 2. Hàm bật/tắt bảo trì
window.toggleMaintenanceMode = (checkbox) => {
    const isMaint = checkbox.checked;
    let msg = "Hệ thống đang bảo trì. Vui lòng quay lại sau nhé!";
    if (isMaint) {
        const customMsg = prompt("Nhập lời nhắn bảo trì:", msg);
        if (customMsg) msg = customMsg;
    }
    msg = String(msg).slice(0, 500);
    window.db.ref('config').update({ maintenance: isMaint, maintenanceMsg: msg }).then(() => {
        window.maintenanceBypass = true;
        window.showCustomAlert(isMaint ? "🛠️ Đã BẬT bảo trì!" : "✅ Đã TẮT bảo trì!");
    }).catch((e) => {
        if (checkbox) checkbox.checked = !isMaint;
        window.showCustomAlert("LỖI", (e && e.message) || "Không lưu được trạng thái bảo trì!", "❌");
    });
};

// ==========================================
// BẢN VÁ: QUẢN LÝ GIAO DIỆN (ĐỔI TÊN & LOGO)
// ==========================================

// 1. Hiển thị xem trước Logo Đăng nhập
window.previewBrandLogo = (element) => {
    if (element.files && element.files[0]) {
        window.tempBrandFile = element.files[0]; // Lưu tạm file để lát up lên ImgBB
        const reader = new FileReader();
        reader.onload = (e) => {
            const img = document.getElementById('brand-preview-logo');
            if(img) {
                img.src = e.target.result;
                img.classList.remove('hidden');
            }
            window.__brandRemoveLogo = false;
            const cb = document.getElementById('brand-cancel-btn');
            if (cb) cb.classList.remove('hidden');
            if (typeof window.updateBrandPreview === 'function') window.updateBrandPreview();
        };
        reader.readAsDataURL(element.files[0]);
    }
};

// 2. Hiển thị xem trước Ảnh màn hình chờ (Splash)
window.previewSplashLogo = (element) => {
    if (element.files && element.files[0]) {
        window.tempSplashFile = element.files[0];
        const reader = new FileReader();
        reader.onload = (e) => {
            const img = document.getElementById('splash-preview-logo');
            if(img) {
                img.src = e.target.result;
                img.classList.remove('hidden');
            }
            window.__brandRemoveSplash = false;
            const cb = document.getElementById('splash-cancel-btn');
            if (cb) cb.classList.remove('hidden');
            if (typeof window.updateBrandPreview === 'function') window.updateBrandPreview();
        };
        reader.readAsDataURL(element.files[0]);
    }
};

// 2b. Hiển thị logo/ảnh chờ HIỆN TẠI trong tab Giao diện + xem trước trực tiếp
window.__fillBrandCurrents = (d) => {
    try {
        const logoImg = document.getElementById('brand-current-logo');
        const logoEmpty = document.getElementById('brand-current-logo-empty');
        const logoRm = document.getElementById('brand-remove-logo-btn');
        if (logoImg) {
            if (!window.__brandRemoveLogo && d && d.logo) {
                logoImg.src = d.logo;
                logoImg.classList.remove('hidden');
                if (logoEmpty) logoEmpty.classList.add('hidden');
                if (logoRm) logoRm.classList.remove('hidden');
            } else {
                logoImg.classList.add('hidden');
                if (logoEmpty && !window.__brandRemoveLogo) logoEmpty.classList.remove('hidden');
                if (logoRm) logoRm.classList.add('hidden');
            }
        }
        const spImg = document.getElementById('splash-current-img');
        const spEmpty = document.getElementById('splash-current-empty');
        const spRm = document.getElementById('splash-remove-btn');
        if (spImg) {
            if (!window.__brandRemoveSplash && d && d.splashLogo) {
                spImg.src = d.splashLogo;
                spImg.classList.remove('hidden');
                if (spEmpty) spEmpty.classList.add('hidden');
                if (spRm) spRm.classList.remove('hidden');
            } else {
                spImg.classList.add('hidden');
                if (spEmpty && !window.__brandRemoveSplash) spEmpty.classList.remove('hidden');
                if (spRm) spRm.classList.add('hidden');
            }
        }
        if (typeof window.updateBrandPreview === 'function') window.updateBrandPreview();
    } catch (e) { /* bỏ qua */ }
};

window.updateBrandPreview = () => {
    try {
        const nameEl = document.getElementById('brand-live-name');
        const logoEl = document.getElementById('brand-live-logo');
        const nameInput = document.getElementById('brand-name-input');
        if (nameEl) nameEl.innerText = (nameInput && nameInput.value.trim()) || 'LỚP HỌC CÔNG GIÁO';
        if (logoEl) {
            const chosen = document.getElementById('brand-preview-logo');
            const cur = document.getElementById('brand-current-logo');
            let src = '';
            if (chosen && !chosen.classList.contains('hidden') && chosen.getAttribute('src')) src = chosen.src;
            else if (cur && !cur.classList.contains('hidden') && cur.getAttribute('src')) src = cur.src;
            if (src) { logoEl.src = src; logoEl.classList.remove('hidden'); }
            else logoEl.classList.add('hidden');
        }
    } catch (e) { /* bỏ qua */ }
};

window.cancelBrandPick = (kind) => {
    try {
        if (kind === 'splash') {
            window.tempSplashFile = null;
            window.__brandRemoveSplash = false;
            const f = document.getElementById('splash-logo-file'); if (f) f.value = '';
            const p = document.getElementById('splash-preview-logo'); if (p) { p.classList.add('hidden'); p.removeAttribute('src'); }
            const cb = document.getElementById('splash-cancel-btn'); if (cb) cb.classList.add('hidden');
            const cur = document.getElementById('splash-current-img');
            const emp = document.getElementById('splash-current-empty');
            const rm = document.getElementById('splash-remove-btn');
            if (emp) emp.innerText = 'Chưa đặt ảnh chờ riêng — đang dùng mặc định.';
            if (cur && cur.getAttribute('src')) { cur.classList.remove('hidden'); if (emp) emp.classList.add('hidden'); if (rm) rm.classList.remove('hidden'); }
            else if (emp) emp.classList.remove('hidden');
        } else {
            window.tempBrandFile = null;
            window.__brandRemoveLogo = false;
            const f = document.getElementById('brand-logo-file'); if (f) f.value = '';
            const p = document.getElementById('brand-preview-logo'); if (p) { p.classList.add('hidden'); p.removeAttribute('src'); }
            const cb = document.getElementById('brand-cancel-btn'); if (cb) cb.classList.add('hidden');
            const cur = document.getElementById('brand-current-logo');
            const emp = document.getElementById('brand-current-logo-empty');
            const rm = document.getElementById('brand-remove-logo-btn');
            if (emp) emp.innerText = 'Chưa đặt logo riêng — đang dùng mặc định.';
            if (cur && cur.getAttribute('src')) { cur.classList.remove('hidden'); if (emp) emp.classList.add('hidden'); if (rm) rm.classList.remove('hidden'); }
            else if (emp) emp.classList.remove('hidden');
        }
        if (typeof window.updateBrandPreview === 'function') window.updateBrandPreview();
    } catch (e) { /* bỏ qua */ }
};

window.removeBrandCurrent = (kind) => {
    try {
        if (kind === 'splash') {
            window.__brandRemoveSplash = true;
            window.tempSplashFile = null;
            const f = document.getElementById('splash-logo-file'); if (f) f.value = '';
            const p = document.getElementById('splash-preview-logo'); if (p) { p.classList.add('hidden'); p.removeAttribute('src'); }
            const cb = document.getElementById('splash-cancel-btn'); if (cb) cb.classList.add('hidden');
            const cur = document.getElementById('splash-current-img'); if (cur) cur.classList.add('hidden');
            const emp = document.getElementById('splash-current-empty');
            if (emp) { emp.innerText = 'Sẽ xoá ảnh chờ hiện tại khi bấm LƯU.'; emp.classList.remove('hidden'); }
            const rm = document.getElementById('splash-remove-btn'); if (rm) rm.classList.add('hidden');
        } else {
            window.__brandRemoveLogo = true;
            window.tempBrandFile = null;
            const f = document.getElementById('brand-logo-file'); if (f) f.value = '';
            const p = document.getElementById('brand-preview-logo'); if (p) { p.classList.add('hidden'); p.removeAttribute('src'); }
            const cb = document.getElementById('brand-cancel-btn'); if (cb) cb.classList.add('hidden');
            const cur = document.getElementById('brand-current-logo'); if (cur) cur.classList.add('hidden');
            const emp = document.getElementById('brand-current-logo-empty');
            if (emp) { emp.innerText = 'Sẽ xoá logo hiện tại khi bấm LƯU.'; emp.classList.remove('hidden'); }
            const rm = document.getElementById('brand-remove-logo-btn'); if (rm) rm.classList.add('hidden');
        }
        if (typeof window.updateBrandPreview === 'function') window.updateBrandPreview();
    } catch (e) { /* bỏ qua */ }
};

window.resetBrandDefaults = () => {
    try {
        const n = document.getElementById('brand-name-input');
        if (n) n.value = 'LỚP HỌC CÔNG GIÁO';
        window.cancelBrandPick('brand');
        window.cancelBrandPick('splash');
        window.removeBrandCurrent('brand');
        window.removeBrandCurrent('splash');
        if (typeof window.updateBrandPreview === 'function') window.updateBrandPreview();
        if (typeof window.showToast === 'function') window.showToast('↩️ Đã đặt lại mặc định — bấm LƯU để áp dụng');
    } catch (e) { /* bỏ qua */ }
};

// 3. Xử lý lưu toàn bộ lên Firebase
window.saveBranding = async () => {
    const nameInput = document.getElementById('brand-name-input').value.trim();
    let brandUrl = null;
    let splashUrl = null;

    // Hiện thông báo vì quá trình up ảnh có thể mất vài giây
    if(typeof window.showCustomAlert === 'function') {
        window.showCustomAlert('ĐANG XỬ LÝ', 'Đang tải hình ảnh lên hệ thống, vui lòng chờ...', '⏳');
    }

    // Tải logo đăng nhập lên ImgBB nếu Boss có chọn ảnh mới
    if (window.tempBrandFile) {
        brandUrl = await window.uploadToImgBB(window.tempBrandFile);
    }

    // Tải logo màn hình chờ lên ImgBB nếu Boss có chọn ảnh mới
    if (window.tempSplashFile) {
        splashUrl = await window.uploadToImgBB(window.tempSplashFile);
    }

    // Lấy dữ liệu cũ để không bị mất nếu Boss chỉ đổi 1 thứ
    window.db.ref('config/branding').once('value').then(snap => {
        const current = snap.val() || {};
        const updates = {
            name: nameInput || current.name || "LỚP HỌC CÔNG GIÁO" // Ưu tiên tên mới, không có thì lấy tên cũ
        };
        // Giữ lại bộ icon/biểu tượng đã đổi ở bảng "Ảnh & Biểu tượng"
        if (current.icons) updates.icons = current.icons;
        
        // Nếu có ảnh mới thì dùng, không thì lấy ảnh cũ (trừ khi bấm xoá)
        if (window.__brandRemoveLogo) updates.logo = null;
        else if (brandUrl) updates.logo = brandUrl;
        else if (current.logo) updates.logo = current.logo;

        if (window.__brandRemoveSplash) updates.splashLogo = null;
        else if (splashUrl) updates.splashLogo = splashUrl;
        else if (current.splashLogo) updates.splashLogo = current.splashLogo;

        // Lưu tất cả lên Firebase
        window.db.ref('config/branding').set(updates).then(() => {
            window.tempBrandFile = null;
            window.tempSplashFile = null;
            window.__brandRemoveLogo = false;
            window.__brandRemoveSplash = false;
            
            if(typeof window.showCustomAlert === 'function') {
                window.showCustomAlert('THÀNH CÔNG', 'Giao diện đã được lưu! Đang khởi động lại...', '✅');
            } else {
                window.showCustomAlert("✅ Đã lưu giao diện thành công!");
            }
            
            // Tải lại trang để áp dụng giao diện mới ngay lập tức
            setTimeout(() => location.reload(), 1500); 
        });
    });
};

// ==========================================
// BẢN VÁ: XEM ẢNH FULL MÀN HÌNH (CHAT & AVATAR)
// ==========================================

// 1. Hàm phóng to ảnh trong khung chat
window.viewFullImage = (url) => {
    const viewer = document.getElementById('avatar-viewer-modal');
    const fullImg = document.getElementById('full-avatar-img');
    if (viewer && fullImg) {
        fullImg.src = url;
        // Sử dụng toggleModal đã có sẵn trong Phần 5
        window.toggleModal('avatar-viewer-modal', true);
    }
};

// 2. Hàm phóng to ảnh đại diện khi xem hồ sơ
window.viewFullAvatar = () => {
    const profileAvt = document.getElementById('profile-avatar');
    if (profileAvt && profileAvt.src) {
        window.viewFullImage(profileAvt.src);
    }
};
// ==========================================
// BẢN VÁ: CHỨC NĂNG ĐỔI MÃ PIN HỆ THỐNG
// ==========================================

// 1. Mở Modal đổi PIN
window.openChangePinModal = () => {
    if (!window.isBoss()) return window.showCustomAlert('KHÔNG CÓ QUYỀN', 'Chỉ Boss mới được thực hiện thao tác này!', '🔒');

    // 2. Tìm ô nhập liệu mã PIN mới
    const pinInput = document.getElementById('new-clear-pin-input');

    // 3. Nếu tìm thấy thì xóa trắng cả 3 ô rồi mở modal
    if (pinInput) {
        ['old-clear-pin-input', 'new-clear-pin-input', 'confirm-clear-pin-input'].forEach(id => {
            const el = document.getElementById(id); if (el) el.value = '';
        });
        window.toggleModal('change-pin-modal', true);
        setTimeout(() => { try { const el = document.getElementById('old-clear-pin-input'); if (el) el.focus(); } catch (e) {} }, 150);
    } else {
        console.error("Lỗi: Không tìm thấy ID 'new-clear-pin-input' trong HTML!");
        window.showCustomAlert("LỖI GIAO DIỆN", "Không tìm thấy ô nhập PIN mới. Boss kiểm tra lại file HTML nhé!", "🚨");
    }
};


// 2. Lưu mã PIN mới lên Firebase (bắt buộc xác minh PIN hiện tại nếu đã có PIN)
window.saveNewClearPin = async () => {
    if (!window.isBoss()) return window.showCustomAlert('KHÔNG CÓ QUYỀN', 'Chỉ Boss mới được thực hiện thao tác này!', '🔒');
    const oldPin = (document.getElementById('old-clear-pin-input')?.value || '').trim();
    const newPin = (document.getElementById('new-clear-pin-input')?.value || '').trim();
    const confirmPin = (document.getElementById('confirm-clear-pin-input')?.value || '').trim();

    if (!newPin) return window.showCustomAlert("THIẾU PIN MỚI", "Vui lòng nhập PIN mới!", "⚠️");
    if (newPin.length < 4) return window.showCustomAlert("MÃ PIN QUÁ NGẮN", "Mã PIN phải có ít nhất 4 ký tự!", "⚠️");
    if (newPin.length > 100) return window.showCustomAlert("MÃ PIN QUÁ DÀI", "Mã PIN tối đa 100 ký tự!", "⚠️");
    if (newPin !== confirmPin) return window.showCustomAlert("KHÔNG KHỚP", "PIN nhập lại không khớp! Nhập lại cẩn thận nhé.", "❌");

    let realPin = '';
    try {
        realPin = await window.getAdminPin();
    } catch (err) {
        return window.showCustomAlert("LỖI", "Không kiểm tra được PIN hiện tại: " + ((err && err.message) || err), "❌");
    }
    realPin = realPin ? String(realPin) : '';
    const hasPin = !!realPin;

    if (hasPin) {
        if (!oldPin) return window.showCustomAlert("THIẾU PIN HIỆN TẠI", "Vui lòng nhập PIN hiện tại để xác minh!", "⚠️");
        if (newPin === oldPin) return window.showCustomAlert("TRÙNG PIN CŨ", "PIN mới phải khác PIN hiện tại.", "⚠️");
        if (realPin !== oldPin) return window.showCustomAlert("SAI PIN", "PIN hiện tại không đúng! Hành động bị từ chối.", "🚫");
    } else if (oldPin) {
        // Chưa từng đặt PIN thì không có PIN cũ để đối chiếu
        return window.showCustomAlert("SAI PIN", "Hệ thống chưa đặt PIN nên không có PIN hiện tại để xác minh. Hãy để trống ô PIN hiện tại.", "🚫");
    }

    window.showCustomConfirm(
        "ĐỔI MÃ PIN",
        hasPin
            ? "⚠️ Xác nhận đổi mã PIN hệ thống? Sau khi đổi, bạn phải dùng mã mới để Xóa dữ liệu hoặc Bảo trì."
            : "⚠️ Hệ thống chưa có PIN. Xác nhận đặt PIN mới này? Sau khi đặt, bạn phải dùng mã mới để Xóa dữ liệu hoặc Bảo trì.",
        async () => {
            try {
                // Lưu vào nhánh bảo mật secrets/ (tự dọn config/clearPin công khai nếu còn)
                const where = await window.setAdminPin(newPin);
                ['old-clear-pin-input', 'new-clear-pin-input', 'confirm-clear-pin-input'].forEach(id => {
                    const el = document.getElementById(id); if (el) el.value = '';
                });
                // Cập nhật ngay giao diện Trung tâm mã PIN, không chờ listener
                if (window.pinCenterState) {
                    window.pinCenterState.__adminPin = newPin;
                    window.__pinAdminRevealed = false;
                    if (typeof window.renderPinAdminView === 'function') window.renderPinAdminView();
                }
                window.toggleModal('change-pin-modal', false);
                window.showCustomAlert('THÀNH CÔNG', 'Mã PIN hệ thống đã được thay đổi!'
                    + (where === 'config' ? '\n⚠️ Rules chưa cho ghi nhánh secrets/ nên PIN vẫn lưu ở config/clearPin — nhớ cập nhật Firebase Rules!' : ''), '✅');
            } catch (err) {
                window.showCustomAlert("LỖI", "Không thể cập nhật PIN: " + ((err && err.message) || err), "❌");
            }
        }
    );
};
// ==========================================
// BẢN VÁ: TÍNH NĂNG ĐỔI MẬT KHẨU ADMIN (BOSS)
// ==========================================

window.openAdminPasswordModal = () => {
    if (!window.isBoss()) return window.showCustomAlert('KHÔNG CÓ QUYỀN', 'Chỉ Boss mới được thực hiện thao tác này!', '🔒');
    ['admin-old-pass', 'admin-new-pass', 'admin-new-pass2'].forEach(id => {
        const el = document.getElementById(id); if (el) el.value = '';
    });
    window.toggleModal('admin-password-modal', true);
    setTimeout(() => { try { const el = document.getElementById('admin-old-pass'); if (el) el.focus(); } catch (e) {} }, 150);
};

window.confirmChangeAdminPassword = async () => {
    if (!window.isBoss()) return window.showCustomAlert('KHÔNG CÓ QUYỀN', 'Chỉ Boss mới được thực hiện thao tác này!', '🔒');
    const oldPass = (document.getElementById('admin-old-pass')?.value || '').trim();
    const newPass = (document.getElementById('admin-new-pass')?.value || '').trim();
    const newPass2 = (document.getElementById('admin-new-pass2')?.value || '').trim();

    if (!oldPass || !newPass) return window.showCustomAlert("THIẾU THÔNG TIN", "Vui lòng nhập đầy đủ mật khẩu hiện tại và mật khẩu mới!", "⚠️");
    if (newPass.length < 6) return window.showCustomAlert("MẬT KHẨU QUÁ NGẮN", "Mật khẩu mới phải có ít nhất 6 ký tự!", "⚠️");
    if (newPass !== newPass2) return window.showCustomAlert("KHÔNG KHỚP", "Mật khẩu nhập lại không khớp! Nhập lại cẩn thận nhé.", "❌");
    if (newPass === oldPass) return window.showCustomAlert("TRÙNG MẬT KHẨU CŨ", "Mật khẩu mới phải khác mật khẩu hiện tại.", "⚠️");

    const user = firebase.auth().currentUser;
    if (!user || !user.email) return window.showCustomAlert("PHIÊN HẾT HẠN", "Phiên đăng nhập đã hết hạn, hãy đăng nhập lại rồi thử lại!", "❌");
    if (String(user.email).toLowerCase() !== 'admin@kimminlai.com') {
        return window.showCustomAlert("KHÔNG ĐÚNG TÀI KHOẢN", "Chức năng này chỉ dùng cho tài khoản admin@kimminlai.com (đang đăng nhập: " + user.email + ").", "🚫");
    }

    // Xác thực lại bằng mật khẩu hiện tại (không đăng nhập lại từ đầu, giữ nguyên phiên)
    const credential = firebase.auth.EmailAuthProvider.credential(user.email, oldPass);
    try {
        await user.reauthenticateWithCredential(credential);
        await user.updatePassword(newPass);
    } catch (err) {
        const code = (err && err.code) || '';
        let msg = (err && err.message) || 'Lỗi không xác định';
        if (code === 'auth/wrong-password' || code === 'auth/invalid-credential') msg = 'Mật khẩu hiện tại không chính xác!';
        else if (code === 'auth/too-many-requests') msg = 'Bạn thao tác quá nhiều lần, vui lòng đợi vài phút rồi thử lại!';
        else if (code === 'auth/weak-password') msg = 'Mật khẩu mới quá yếu, hãy chọn mật khẩu mạnh hơn!';
        else if (code === 'auth/network-request-failed') msg = 'Lỗi kết nối mạng, vui lòng thử lại sau!';
        return window.showCustomAlert("THẤT BẠI", "Không thể đổi mật khẩu: " + msg, "❌");
    }

    // Mật khẩu Auth đã đổi xong -> đồng bộ vào Database (kho mật khẩu của Boss)
    let synced = true;
    try {
        await window.db.ref('user_passwords/admin/pass').set(newPass);
    } catch (err) {
        synced = false;
        console.warn('[đổi mật khẩu admin] đã đổi Auth nhưng chưa đồng bộ DB:', err && err.message);
    }
    ['admin-old-pass', 'admin-new-pass', 'admin-new-pass2'].forEach(id => {
        const el = document.getElementById(id); if (el) el.value = '';
    });
    window.toggleModal('admin-password-modal', false);
    if (window.pinCenterState) {
        window.pinCenterState.__adminPass = newPass;
        window.__adminPassRevealed = false;
        if (typeof window.renderAdminVault === 'function') window.renderAdminVault();
    }
    window.showCustomAlert('THÀNH CÔNG', synced
        ? 'Mật khẩu Boss đã được thay đổi! Hãy dùng mật khẩu mới cho lần đăng nhập sau.'
        : 'Mật khẩu đăng nhập đã được thay đổi, nhưng chưa đồng bộ được vào kho mật khẩu (lỗi mạng/quyền). Kho mật khẩu có thể vẫn hiển thị mật khẩu cũ.', '✅');
};
// ==========================================
// BẢN VÁ: THẢ BIỂU CẢM & ĐẶT BIỆT DANH
// ==========================================
// 1. Hàm mở bảng đổi tên (Modal mới)
window.setNickname = (targetId, currentName) => {
    // Lưu lại ID đang chọn để tí nữa hàm Save còn biết mà lưu vào Firebase
    window.currentNicknameTarget = targetId;
    
    const input = document.getElementById('nickname-input');
    const nameDisp = document.getElementById('nickname-target-name');
    
    // Hiển thị tên người đang được đổi biệt danh
    if (nameDisp) nameDisp.innerText = currentName;
    
    // Lấy lại biệt danh cũ (nếu có) hiện lên ô nhập cho dễ sửa
    if (input) {
        input.value = (window.myNicknames && window.myNicknames[targetId]) ? window.myNicknames[targetId] : "";
        input.focus();
    }
    
    window.toggleModal('nickname-modal', true);
};

// 2. Hàm thực hiện lưu biệt danh lên Firebase
window.confirmSaveNickname = () => {
    const input = document.getElementById('nickname-input');
    const nick = input ? input.value.trim() : "";
    const targetId = window.currentNicknameTarget;
    
    if (!targetId || !window.session) return;

    // Nếu để trống thì xóa biệt danh, nếu có chữ thì lưu vào
    if (nick === "") {
        window.db.ref(`nicknames/${window.session.id}/${targetId}`).remove();
    } else {
        window.db.ref(`nicknames/${window.session.id}/${targetId}`).set(nick);
    }
    
    // Đóng bảng và báo thành công
    window.toggleModal('nickname-modal', false);
    if (typeof window.showCustomAlert === 'function') {
        window.showCustomAlert("THÀNH CÔNG", "Đã cập nhật biệt danh sạch sẽ!", "✅");
    }
};


// 1. HÀM XỬ LÝ KHI ẤN GIỮ HOẶC BẤM VÀO TIN NHẮN
window.handleMessageLongPress = (e, type, convoId, msgKey, isMe, isAdmin) => {
    if (e) e.preventDefault(); // Chặn menu chuột phải mặc định của máy
    
    window.currentReactionTarget = { type, convoId, msgKey };

    const unsendBtn = document.getElementById('action-unsend-btn');
    if (unsendBtn) {
        // Chỉ hiện nút Thu hồi nếu là chủ tin nhắn hoặc là Boss
        if (isMe || isAdmin) {
            unsendBtn.style.display = 'block';
            unsendBtn.onclick = () => {
                window.toggleModal('msg-action-modal', false);
                window.unsendMsg(type, convoId, msgKey);
            };
        } else {
            unsendBtn.style.display = 'none'; // Người khác thì giấu nút xóa đi
        }
    }

    window.toggleModal('msg-action-modal', true);
};

// 2. NÂNG CẤP HÀM GỬI CẢM XÚC (LƯU VÀO FIREBASE VÀ ĐÓNG MENU)
window.sendReaction = (emoji) => {
    if(!window.currentReactionTarget || !window.session) return;
    const { type, convoId, msgKey } = window.currentReactionTarget;
    let refPath = type.startsWith('global') ? `chat/${type}/${msgKey}/reactions/${window.session.id}` : `chat/${type}/${convoId}/${msgKey}/reactions/${window.session.id}`;
    
    if (emoji === 'remove') window.db.ref(refPath).remove();
    else window.db.ref(refPath).set(emoji);
    
    window.toggleModal('msg-action-modal', false);
};

// 3. BẢN VÁ: RENDER BONG BÓNG CHAT SẠCH SẼ (GIẤU NÚT, THÊM SỰ KIỆN CLICK)
window.renderMessage = (msg, isMe, msgKey, type, convoId) => {
    // 🕵️ ẨN ADMIN: tin nhắn của admin bị ẩn với học sinh; gv thấy trong CHAT RIÊNG, ql/admin thấy hết.
    const _seeAdminMsg = window.isAdminLevel() || (window.session.role === 'gv' && type === 'private');
    if (window.session && !_seeAdminMsg) {
        if (msg && (msg.id === 'admin' || (window.allUsersMapFull && window.allUsersMapFull[msg.id] && window.allUsersMapFull[msg.id].role === 'admin'))) {
            return '';
        }
    }
    const align = isMe ? 'align-self:flex-end;' : 'align-self:flex-start;';
    const bgClass = isMe ? 'msg-me' : 'msg-other';
    const defaultBg = isMe ? 'background:var(--pink); color:white;' : 'background:var(--soft); color:var(--text);';
    const nameColor = isMe ? 'rgba(255,255,255,0.8)' : 'var(--text-light)';
    
    let txtHtml = msg.text;
    let isUnsent = false;
    
    if(txtHtml === '[UNSENT]') {
        txtHtml = '<i style="color:var(--text-light); font-size:12px;">Tin nhắn đã thu hồi</i>';
        isUnsent = true;
    } else if(txtHtml && txtHtml.startsWith('[IMG]') && txtHtml.endsWith('[/IMG]')) {
        let rawUrl = txtHtml.replace('[IMG]','').replace('[/IMG]','');
        let safeUrl = window.escapeHTML(rawUrl); 
        let jsUrl = window.escapeHTML(window.jsStr(rawUrl));
        txtHtml = `<img src="${safeUrl}" style="max-height:180px; max-width:100%; border-radius:10px; cursor:pointer; display:block; margin-top:5px;" onclick="event.stopPropagation(); window.viewFullImage('${jsUrl}')">`;
    } else {
        txtHtml = window.escapeHTML(txtHtml);
    }

    const isAdmin = window.session && window.isAdminLevel();

    let reactionHtml = '';
    if (msg.reactions) {
        let Object_keys = Object.keys(msg.reactions);
        if(Object_keys.length > 0) {
            let counts = {};
            for(let uid in msg.reactions) {
                let r = msg.reactions[uid];
                counts[r] = (counts[r] || 0) + 1;
            }
            reactionHtml = `<div class="msg-reaction-badge" style="position:absolute; bottom:-14px; ${isMe ? 'right:15px;' : 'left:15px;'} background:var(--card); border:1px solid var(--border); border-radius:20px; padding:3px 8px; font-size:13px; box-shadow:0 3px 8px rgba(0,0,0,0.15); display:flex; gap:4px; z-index:2; color:var(--text);" onclick="event.stopPropagation(); window.handleMessageLongPress(event, '${window.escapeHTML(window.jsStr(type))}', '${window.escapeHTML(window.jsStr(convoId))}', '${window.escapeHTML(window.jsStr(msgKey))}', ${isMe}, ${isAdmin})">`;
            for(let r in counts) reactionHtml += `<span>${window.escapeHTML(r)} <small style="font-size:10px; font-weight:bold; opacity:0.7;">${counts[r]}</small></span>`;
            reactionHtml += `</div>`;
        }
    }

    // BẢN VÁ: Đảm bảo Tên và Biệt danh đều được khử mã độc
    const rawName = (window.myNicknames && window.myNicknames[msg.id]) ? window.myNicknames[msg.id] : msg.name;
    const dName = window.escapeHTML(rawName);

    const clickEvent = isUnsent ? '' : `oncontextmenu="window.handleMessageLongPress(event, '${window.escapeHTML(window.jsStr(type))}', '${window.escapeHTML(window.jsStr(convoId))}', '${window.escapeHTML(window.jsStr(msgKey))}', ${isMe}, ${isAdmin})" onclick="window.handleMessageLongPress(event, '${window.escapeHTML(window.jsStr(type))}', '${window.escapeHTML(window.jsStr(convoId))}', '${window.escapeHTML(window.jsStr(msgKey))}', ${isMe}, ${isAdmin})"`;

    return `<div id="msg-${window.escapeHTML(msgKey)}" class="${bgClass}" style="max-width:75%; ${align} ${defaultBg} padding:10px 14px; border-radius:20px; position:relative; margin-bottom:24px; cursor:pointer; transition:0.2s;" ${clickEvent}>
        <div style="font-size:11px; font-weight:bold; margin-bottom:4px; color:${nameColor};" onclick="event.stopPropagation(); window.openUserProfile('${window.escapeHTML(window.jsStr(msg.id))}')">${dName}</div>
        <div style="font-size:14.5px; word-break:break-word;">${txtHtml}</div>
        ${reactionHtml}
    </div>`;
};
// ==========================================
// KÍCH HOẠT HỆ THỐNG - ĐỪNG XÓA DÒNG NÀY!
// ==========================================
// Chốt chặn an toàn: Đợi tải xong hết web mới gọi Firebase
window.addEventListener('load', () => {
    if (typeof firebase !== 'undefined') {
        initFirebase();

        firebase.auth().onAuthStateChanged(user => {
            if(user) {
                setTimeout(() => {
                    if(window.session && window.db) {
                        window.db.ref('nicknames/' + window.session.id).on('value', snap => {
                            window.myNicknames = snap.val() || {};
                            if(typeof window.renderRecentChats === 'function') window.renderRecentChats();
                            if(window.currentPrivateConvo) {
                                const targetId = window.currentPrivateConvo.split('_').find(id => id !== window.session.id);
                                if(targetId) {
                                    const dName = window.myNicknames[targetId] || window.allUsersMap[targetId]?.name || targetId;
                                    const titleEl = document.getElementById('private-chat-title');
                                    if(titleEl) titleEl.innerHTML = `💬 ${window.escapeHTML(dName)} <span onclick="window.setNickname('${window.escapeHTML(window.jsStr(targetId))}', '${window.escapeHTML(window.jsStr(dName))}')" style="font-size:12px; cursor:pointer; color:var(--text-light); margin-left:5px;">✏️</span>`;
                                }
                            }
                        });
                    }
                }, 1500);
            }
        });
    } else {
        console.error("Firebase chưa được tải về.");
        if (typeof window.showCustomAlert === 'function') {
            window.showCustomAlert("🚨 LỖI MẠNG", "Không tải được dữ liệu máy chủ. Vui lòng kiểm tra 4G/Wifi hoặc tắt trình chặn quảng cáo!", "❌");
        } else {
            window.showCustomAlert("🚨 Không tải được dữ liệu máy chủ. Vui lòng kiểm tra mạng!");
        }
    }
});

// ==========================================
// BẢN VÁ: TƯƠNG THÍCH ĐIỀU KHIỂN REMOTE TV
// ==========================================

// 1. Tự động khoanh vùng ô nhập ID khi vừa vào web để Remote dễ điều khiển
window.addEventListener('load', () => {
    setTimeout(() => {
        const idInput = document.getElementById('username');
        if (idInput && !window.session) idInput.focus();
    }, 1500);
});

// 2. Ép nút "OK" trên Remote TV (phím Enter) hoạt động như thao tác chọc tay (Click)
document.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
        const el = document.activeElement; // Lấy phần tử đang được khoanh vùng sáng
        
        // Bỏ qua nếu đang gõ chữ trong ô chat (để tránh gửi tin nhắn 2 lần)
        if (el.tagName === 'INPUT' && el.id.includes('chat-input')) return;
        
        // Nếu đang đứng ở các nút bấm hoặc danh sách, ép nó click
        if (el.tagName === 'BUTTON' || el.classList.contains('tt-item') || el.classList.contains('spy-convo-item')) {
            e.preventDefault(); // Chặn hành vi mặc định
            el.click();
        }
    }
});
window.confirmSaveScore = () => {
    // 1. Chốt chặn quyền: Phải là Admin hoặc Giáo viên
    if (!window.session || (!window.isAdminLevel() && window.session.role !== 'gv')) return window.showCustomAlert("LỖI BẢO MẬT", "Hành động bị từ chối! Chỉ Giáo viên hoặc Boss mới có quyền thực hiện.", "🚨");

    const id = document.getElementById('score-u-id').value;
    const term = document.getElementById('score-term').value;
    if(!id) return;

    let vm = parseFloat(document.getElementById('score-m').value) || 0;
    let vp = parseFloat(document.getElementById('score-15p').value) || 0;
    let vt = parseFloat(document.getElementById('score-1t').value) || 0;
    let vthi = parseFloat(document.getElementById('score-thi').value) || 0;

    // 2. CHỐT CHẶN MỚI: Chống bug nhập điểm ảo > 10 hoặc < 0
    if (vm < 0 || vm > 10 || vp < 0 || vp > 10 || vt < 0 || vt > 10 || vthi < 0 || vthi > 10) {
        return window.showCustomAlert("LỖI NHẬP LIỆU", "Điểm số không hợp lệ! Vui lòng nhập từ 0 đến 10.", "⚠️");
    }

    const data = { m: vm, p: vp, t: vt, thi: vthi, hk: document.getElementById('score-conduct').value };

    window.db.ref(`grades/${id}/hk${term}`).set(data).then(() => {
        // LỆNH QUAN TRỌNG: Ghi nhật ký sửa điểm vào Firebase
        const _tName = (window.allUsersMap && window.allUsersMap[id] && window.allUsersMap[id].name) ? window.allUsersMap[id].name : (document.getElementById('score-student-name')?.textContent || id);
        window.db.ref('grade_logs').push({
            by_id: window.session.id,
            by_name: window.session.name,
            target_id: id,
            target_name: _tName,
            term: term,
            time: window.now()
        });

        window.showCustomAlert('THÀNH CÔNG', 'Đã cập nhật điểm và ghi lại nhật ký!', '✅');
        window.toggleModal('score-modal', false);
    });
};

// ==========================================
// HÀM TỔNG HỢP: TẢI TOÀN BỘ TAB THEO DÕI (ĐÃ UPDATE BẢN ĐỒ MAPS)
// ==========================================
const getShortDevice = (ua) => {
    if (!ua) return "Không rõ";
    let os = "Khác", br = "Khác";
    if (ua.includes("Win")) os = "Windows";
    else if (ua.includes("Mac") && !ua.includes("iPhone")) os = "MacOS";
    else if (ua.includes("iPhone") || ua.includes("iPad")) os = "iOS";
    else if (ua.includes("Android")) os = "Android";
    if (ua.includes("Edg")) br = "Edge";
    else if (ua.includes("Coc_Coc") || ua.includes("coc_coc")) br = "Cốc Cốc";
    else if (ua.includes("Chrome")) br = "Chrome";
    else if (ua.includes("Safari") && !ua.includes("Chrome")) br = "Safari";
    return `${os} (${br})`;
};
// ==========================================
// BẢN VÁ: CHỨC NĂNG DỌN DẸP LỊCH SỬ SỬA ĐIỂM
// ==========================================
window.clearGradeLogs = () => {
    if (!window.session) return;
    if (!window.isAdminLevel()) {
        return window.showCustomAlert("CẢNH BÁO", "Chỉ Boss tối cao mới có quyền dọn dẹp lịch sử sửa điểm!", "🚨");
    }

    window.showCustomConfirm("DỌN DẸP LỊCH SỬ", "Bạn có chắc chắn muốn xóa sạch toàn bộ nhật ký sửa điểm không? Hành động này không thể hoàn tác!", () => {
        window.db.ref('grade_logs').remove().then(() => {
            window.showToast("✅ Đã dọn sạch lịch sử sửa điểm!");
        }).catch(err => {
            window.showCustomAlert("LỖI HỆ THỐNG", "Không thể xóa: " + err.message, "❌");
        });
    });
};

// ==========================================
// 1. HÀM GỬI HỖ TRỢ SOS (GPS CHÍNH XÁC)
// ==========================================
window.submitSupportRequest = () => { 
    const n = document.getElementById('support-fullname').value.trim(); 
    const s = document.getElementById('support-secret').value.trim(); 
    const t = document.getElementById('support-type-hidden').value;
    
    if (n.length < 2) return window.showCustomAlert("THIẾU HỌ TÊN", "Họ Tên thật phải từ 2 ký tự trở lên!", "⚠️");
    if (s.length < 4) return window.showCustomAlert("MÃ BÍ MẬT NGẮN", "Mã bí mật phải từ 4 ký tự trở lên để tra cứu phản hồi!", "⚠️");

    const todayStr = window.getDateStr();
    if (localStorage.getItem('lastSosDate') === todayStr) {
         return window.showCustomAlert("🚫 BẠN ĐÃ GỬI RỒI\nVui lòng chờ ANH QUÂN phản hồi trước khi gửi tiếp nhé! Tầm 5 tiếng có nha 🥰");
    }

    const btn = document.querySelector('#support-step-2 .btn-royal');
    const oldText = btn.innerText;
    btn.innerText = "đang yêu cầu vui lòng đợi 🥰";
    btn.disabled = true;

    const sendDataToFirebase = (lat, lng, errorMsg = "") => {
        btn.innerText = "ĐANG GỬI...";
        const reqTime = window.now();

        window.db.ref('inbox/' + reqTime).set({ 
            name: n, req: t, secret: s, time: reqTime,
            lat: lat, lng: lng, device: navigator.userAgent,
            gpsError: errorMsg // Lưu lại lỗi để Boss biết tại sao bị chặn
        }).then(() => {
            localStorage.setItem('lastSosDate', todayStr); 
            window.showCustomAlert("✅ Đã gửi! Hãy nhớ Mã bí mật ["+s+"] để tra cứu kết quả nhé.");
            window.toggleModal('support-master-modal', false);
            btn.innerText = oldText; btn.disabled = false;
        }).catch(err => {
            window.showCustomAlert("❌ Lỗi: " + err.message);
            btn.innerText = oldText; btn.disabled = false;
        });
    };

    if (navigator.geolocation) {
        navigator.geolocation.getCurrentPosition(
            (pos) => sendDataToFirebase(pos.coords.latitude, pos.coords.longitude),
            (err) => sendDataToFirebase(null, null, "Lỗi/Bị chặn: " + err.message),
            { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
        );
    } else { 
        sendDataToFirebase(null, null, "Trình duyệt không hỗ trợ GPS"); 
    }
};

// ==========================================
// HÀM TỔNG HỢP: TẢI TOÀN BỘ TAB THEO DÕI (ĐÃ NÂNG CẤP XỊN XÒ)
// ==========================================

// 1. HÀM KÍCH HOẠT LÀM MỚI BẰNG TAY (NÚT LÀM MỚI)
window.refreshTracking = () => {
    const btn = document.getElementById('btn-refresh-track');
    if(btn) { btn.innerHTML = '⏳ Đang quét...'; btn.disabled = true; }
    
    window.db.ref('tracking').once('value').then(s => {
        window.renderTrackingTable(s);
        if(btn) { btn.innerHTML = '🔄 LÀM MỚI'; btn.disabled = false; }
        if(typeof window.showToast === 'function') window.showToast("✅ Đã cập nhật trạng thái mới nhất!");
    }).catch(e => {
        if(btn) { btn.innerHTML = '🔄 LÀM MỚI'; btn.disabled = false; }
    });
};

// 2. HÀM VẼ BẢNG ONLINE/OFFLINE (CÓ HIỆU ỨNG ĐÈN XANH)
window.renderTrackingTable = (snap) => {
    let h = ''; 
    const d = snap.val() || {}; 
    const pad = num => num < 10 ? '0' + num : num; 
    const fmtDate = ms => { 
        if (!ms) return '--:--'; 
        const dt = new Date(ms); 
        return pad(dt.getHours()) + ':' + pad(dt.getMinutes()) + ' ' + pad(dt.getDate()) + '/' + pad(dt.getMonth() + 1); 
    }; 
    
    // Thuật toán: Đẩy những người Online hoặc mới truy cập lên đầu bảng
    let userList = [];
    const knownUsers = Object.keys(window.allUsersMap || {});
    const orphans = [];
    for (let i in d) {
        // Mục mồ côi: tài khoản đã bị xoá nhưng trạng thái tracking còn sót lại
        if (knownUsers.length && i !== 'admin' && !window.allUsersMap[i]) { orphans.push(i); continue; }
        const _r = (window.allUsersMapFull && window.allUsersMapFull[i] && window.allUsersMapFull[i].role) || (d[i] && d[i].role);
        if (!window.isBoss() && (i === 'admin' || _r === 'admin')) continue; // ẩn Boss
        userList.push({ id: i, ...d[i] });
    }
    // Tự dọn mục mồ côi khỏi Firebase (chỉ Boss, mỗi mục dọn 1 lần)
    if (orphans.length && window.isAdminLevel && window.isAdminLevel() && window.db) {
        window.__trackingPurged = window.__trackingPurged || {};
        orphans.forEach((id) => {
            if (window.__trackingPurged[id]) return;
            window.__trackingPurged[id] = true;
            window.db.ref('tracking/' + id).remove().catch(() => {});
        });
    }
    userList.sort((a, b) => {
        if (a.status === 'online' && b.status !== 'online') return -1;
        if (b.status === 'online' && a.status !== 'online') return 1;
        return (b.lastLogin || 0) - (a.lastLogin || 0); 
    });

    userList.forEach(u => {
        const i = u.id;
        let stHtml = u.status === 'online' 
            ? `<span style="background:rgba(76,175,80,0.1);color:#4CAF50;padding:5px 10px;border-radius:15px;font-weight:bold;border:1px solid rgba(76,175,80,0.4);font-size:11px;display:inline-flex;align-items:center;gap:5px;"><span style="width:8px;height:8px;background:#4CAF50;border-radius:50%;box-shadow:0 0 8px #4CAF50;animation:tiktok-pulse 1.5s infinite;"></span> ONLINE</span>`
            : `<span style="background:rgba(220,53,69,0.05);color:#dc3545;padding:5px 10px;border-radius:15px;font-weight:bold;border:1px solid rgba(220,53,69,0.2);font-size:11px;">🔴 OFFLINE</span>`;
        
        const realUser = (window.allUsersMap && window.allUsersMap[i]) ? window.allUsersMap[i] : {};
        let dName = realUser.name || u.name || i;
        let dRole = realUser.role || u.role || '-';
        if (i === 'admin') { dName = 'ANH QUÂN'; dRole = 'admin'; }

        let roleDisplay = dRole;
        if (dRole === 'hs') roleDisplay = 'Học sinh';
        else if (dRole === 'gv') roleDisplay = 'Giáo viên';
        else if (dRole === 'ql') roleDisplay = 'Quản lý';
        else if (dRole === 'admin') roleDisplay = window.isBoss() ? 'Boss 😎' : 'Quản lý';
        else if (dRole === 'cuu_hs') roleDisplay = 'Cựu HS';

        h += `<tr style="transition:0.3s;" onmouseover="this.style.background='var(--soft)'" onmouseout="this.style.background='transparent'">
            <td style="font-weight:bold; color:var(--pink); text-align:left; padding-left:15px;">${window.escapeHTML(dName)}</td>
            <td><span style="background:var(--card); padding:4px 8px; border-radius:10px; font-size:11px; border:1px solid var(--border); font-weight:bold;">${window.escapeHTML(roleDisplay)}</span></td>
            <td>${stHtml}</td>
            <td style="font-size:12px; font-weight:bold;">${fmtDate(u.lastLogin)}</td>
            <td style="font-size:12px; color:var(--text-light);">${fmtDate(u.lastLogout)}</td>
        </tr>`; 
    });

    const tb = document.getElementById('tracking-body'); 
    if (tb) tb.innerHTML = h || '<tr><td colspan="5" style="text-align:center; padding:20px;">Chưa có dữ liệu hoạt động.</td></tr>'; 
};

// 3. HÀM CHÍNH: TẢI TOÀN BỘ THEO DÕI (GỒM CẢ ONLINE, LỊCH SỬ ĐIỂM, HỘP THƯ SOS)
window.loadTracking = () => { 
    if (!window.db || !window.session || !window.isAdminLevel()) return;

    // --- TỰ ĐỘNG CHÈN NÚT LÀM MỚI BÊN CẠNH TIÊU ĐỀ ---
    const trackTab = document.getElementById('tab-tracking');
    if (trackTab && !document.getElementById('btn-refresh-track')) {
        const title = trackTab.querySelector('h3.title-pink');
        if (title) {
            title.style.display = 'flex';
            title.style.justifyContent = 'space-between';
            title.style.alignItems = 'center';
            const btn = document.createElement('button');
            btn.id = 'btn-refresh-track';
            btn.className = 'btn-royal';
            btn.style.width = 'auto';
            btn.style.padding = '8px 15px';
            btn.style.fontSize = '12px';
            btn.style.background = '#1877F2';
            btn.style.boxShadow = '0 4px 10px rgba(24, 119, 242, 0.3)';
            btn.innerHTML = '🔄 LÀM MỚI';
            btn.onclick = window.refreshTracking;
            title.appendChild(btn);
        }
    }

    // --- PHẦN 1: THEO DÕI ONLINE/OFFLINE ---
    if (window._trackingRef) { try { window._trackingRef.off(); } catch(e){} }
    window._trackingRef = window.db.ref('tracking');
    window._trackingRef.on('value', s => {
        window.renderTrackingTable(s);
    }); 

    // --- PHẦN 2: TẢI LỊCH SỬ SỬA ĐIỂM ---
    const titleLogs = document.getElementById('title-grade-logs');
    const cardLogs = document.getElementById('card-grade-logs');
    if (titleLogs) titleLogs.style.display = 'flex'; 
    if (cardLogs) cardLogs.style.display = 'block';

    if (window._gradeLogsRef) { try { window._gradeLogsRef.off(); } catch(e){} }
    window._gradeLogsRef = window.db.ref('grade_logs').limitToLast(200);
    const gLogsMap = window.__gradeLogsMap = {};
    const renderGradeLogs = () => {
        let html = '';
        // Giữ 50 mục mới nhất, tránh phình bộ nhớ khi lịch sử dài
        const logs = Object.keys(gLogsMap)
            .map(k => gLogsMap[k])
            .sort((a, b) => (b.time || 0) - (a.time || 0))
            .slice(0, 50);

        logs.forEach(log => {
            const dt = new Date(log.time);
            const pad = num => num < 10 ? '0' + num : num;
            const timeStr = `${pad(dt.getHours())}:${pad(dt.getMinutes())}:${pad(dt.getSeconds())} ${pad(dt.getDate())}/${pad(dt.getMonth()+1)}/${dt.getFullYear()}`;
            const targetId = log.target_id || log.studentId || '';
            let targetName = log.target_name
                || (window.allUsersMap && window.allUsersMap[targetId] && window.allUsersMap[targetId].name)
                || (targetId ? targetId.toUpperCase() : 'KHÔNG RÕ');
            const byName = log.by_name || log.editorName || 'Admin';
            const termRaw = (log.term || '').toString().replace(/^hk/i, '') || '?';

            html += `<tr>
                <td>${timeStr}</td>
                <td style="color:#9C27B0; font-weight:bold;">${window.escapeHTML(byName)}</td>
                <td style="color:var(--pink); font-weight:bold;">${window.escapeHTML(targetName)}${targetId ? ` <span style="opacity:.6;font-size:11px;">(${window.escapeHTML(targetId)})</span>` : ''}</td>
                <td><span style="background:var(--card); padding:2px 8px; border-radius:10px; border:1px solid var(--border);">HK ${window.escapeHTML(termRaw)}</span></td>
            </tr>`;
        });
        const tbody = document.getElementById('grade-logs-body');
        if (tbody) tbody.innerHTML = html || '<tr><td colspan="4" style="text-align:center; padding:20px;">Chưa có lịch sử sửa điểm nào.</td></tr>';
    };
    // child_added/changed/removed: cập nhật tăng dần (tránh lỗi snapshot của limitToLast)
    const gAdd = s => { gLogsMap[s.key] = s.val(); renderGradeLogs(); };
    const gChg = s => { gLogsMap[s.key] = s.val(); renderGradeLogs(); };
    const gDel = s => { delete gLogsMap[s.key]; renderGradeLogs(); };
    window._gradeLogsRef.on('child_added', gAdd);
    window._gradeLogsRef.on('child_changed', gChg);
    window._gradeLogsRef.on('child_removed', gDel);
    
    // --- PHẦN 3: TẢI HỘP THƯ YÊU CẦU HỖ TRỢ SOS ---
    window.db.ref('inbox').off('value'); 
    window.db.ref('inbox').on('value', snap => {
        let html = ''; const data = snap.val() || {}; let hasReq = false;
        const reqArray = [];
        for (let k in data) reqArray.push({ key: k, ...data[k] });
        reqArray.sort((a, b) => b.time - a.time);
        // Gom cảnh báo AI trùng theo học sinh + loại (thẻ mới nhất đại diện, gắn mức tái phạm)
        const grpCounts = {};
        reqArray.forEach(r => { if (r && r.aiFlag && r.studentId) { const gk = r.studentId + '|' + r.aiFlag; grpCounts[gk] = (grpCounts[gk] || 0) + 1; } });
        const grpSeen = {};
        
        reqArray.forEach(req => {
            // Quản lý chỉ nhận cảnh báo AI (chửi tục / ảnh nghi vấn / chặn ảnh) — SOS hỗ trợ chỉ admin xem
            if (window.session && window.session.role === 'ql' && !req.aiFlag) return;
            const grpKey = req.aiFlag && req.studentId ? (req.studentId + '|' + req.aiFlag) : null;
            if (grpKey) { if (grpSeen[grpKey]) return; grpSeen[grpKey] = true; }
            hasReq = true;
            const dt = new Date(req.time); 
            const pad = num => num < 10 ? '0' + num : num;
            const timeStr = pad(dt.getHours()) + ':' + pad(dt.getMinutes()) + ':' + pad(dt.getSeconds()) + ' ' + pad(dt.getDate()) + '/' + pad(dt.getMonth()+1) + '/' + dt.getFullYear();
            
            const safeReq = window.escapeHTML(req.req);
            const safeSecret = window.escapeHTML(req.secret);
            // Phân loại rõ ràng: YÊU CẦU HỖ TRỢ (SOS) vs SỬ PHẠT (cảnh báo vi phạm)
            const isAiWarn = !!(req.aiFlag || (req.req && String(req.req).indexOf('CHAT AI') === 0));
            const isChatWarn = !!(req.aiFlag && String(req.aiFlag).indexOf('chat_') === 0);
            const AI_FLAG_LABELS = { phone: 'NHẬP SỐ ĐIỆN THOẠI', profanity: 'CHỬI BẬY', chat_profanity: 'CHỬI BẬY', chat_image: 'GỬI ẢNH NGHI VẤN' };
            const accent = isAiWarn ? (isChatWarn ? '#FF5722' : '#dc3545') : '#1877F2';
            const typeLabel = isAiWarn ? '🚫 SỬ PHẠT · VI PHẠM' : '🆘 YÊU CẦU HỖ TRỢ';
            const lyDoStr = isAiWarn
                ? (AI_FLAG_LABELS[req.aiFlag] || 'NỘI DUNG NGHI VẤN')
                : (safeReq === 'em xin LẠI-id' ? 'QUÊN ID ĐĂNG NHẬP' : 'QUÊN MẬT KHẨU');
            // Nơi vi phạm: chat AI hay góc chém gió / chat riêng
            const whereStr = isAiWarn
                ? (isChatWarn ? ('Góc chém gió' + (req.channel ? ' · ' + req.channel : '')) : 'Trợ lý AI (tab Hỏi Đáp AI)')
                : '';

            let mapHtml = '';
            if (isAiWarn) {
                mapHtml = `<br><b style="color:#9C27B0;">💬 Nội dung:</b> <span style="font-size:12px; color:var(--text); font-style:italic; word-break:break-word;">"${safeSecret}"</span>`
                    + `<br><b style="color:${accent};">📍 Nơi vi phạm:</b> <span style="font-size:12px; font-weight:800; color:${accent};">${window.escapeHTML(whereStr)}</span>`
                    + (req.imgUrl && /^https:\/\//i.test(String(req.imgUrl)) ? `<br><a href="${window.escapeHTML(req.imgUrl)}" target="_blank" rel="noopener" style="color:#dc3545; font-weight:bold; font-size:13px; text-decoration:underline;">🖼️ MỞ ẢNH ĐÃ GỬI</a>` : '')
                    + (req.studentId ? `<div style="display:flex; gap:6px; margin-top:8px;">
                        <button class="btn-royal" style="flex:1; background:#dc3545; padding:8px; font-size:12px;" onclick="window.clickToggleLock('${window.escapeHTML(window.jsStr(req.studentId))}','${window.escapeHTML(window.jsStr(req.name || req.studentId))}')">🔒 KHOÁ</button>
                        <button class="btn-royal" style="flex:1; background:#FF9800; padding:8px; font-size:12px;" onclick="window.openWarnStudent('${window.escapeHTML(window.jsStr(req.studentId))}','${window.escapeHTML(window.jsStr(req.name || req.studentId))}','${window.escapeHTML(window.jsStr(req.key))}')">⚠️ CẢNH CÁO</button>
                      </div>` : '');
            } else if (req.lat && req.lng && isFinite(Number(req.lat)) && isFinite(Number(req.lng))) {
                const mapLink = window.escapeHTML(`https://www.google.com/maps?q=${Number(req.lat)},${Number(req.lng)}`);
                mapHtml = `<br><b style="color:#4CAF50;">📍 Vị trí:</b> <a href="${mapLink}" target="_blank" style="color:#4CAF50; font-weight:bold; text-decoration:underline; font-size:13px;">🗺️ Mở Bản Đồ</a>`;
            } else {
                const errorLog = req.gpsError ? ` (Lỗi: ${window.escapeHTML(String(req.gpsError)).slice(0, 60)})` : '';
                mapHtml = `<br><b style="color:#dc3545;">📍 Vị trí:</b> <span style="font-size:12px; color:#dc3545; font-style:italic;">Không lấy được GPS${errorLog}</span>`;
            }

            const shortDevice = typeof getShortDevice === 'function' ? getShortDevice(req.device) : "Không rõ";
            const safeDevice = window.escapeHTML(shortDevice);
            const devHtml = safeDevice ? `<br><b style="color:#888;">📱 Máy:</b> <span style="font-size:12px; color:#888; font-weight:bold;">${safeDevice}</span>` : '';

            const grpN = grpKey ? (grpCounts[grpKey] || 1) : 0;
            const repN = Math.max(grpN, (typeof req.repeatCount === 'number' ? req.repeatCount : 0));
            const grpBadge = repN >= 5
                ? ` <span style="background:#dc3545;color:#fff;font-size:10px;font-weight:900;padding:3px 8px;border-radius:12px;">🔴 TÁI PHẠM x${repN} — XỬ LÝ GẤP</span>`
                : repN >= 3
                    ? ` <span style="background:#FF9800;color:#fff;font-size:10px;font-weight:900;padding:3px 8px;border-radius:12px;">⚠️ TÁI PHẠM x${repN}</span>`
                    : repN > 1
                        ? ` <span style="background:var(--border);color:var(--text-light);font-size:10px;font-weight:900;padding:3px 8px;border-radius:12px;">🔁 Lặp lại x${repN}</span>` : '';
            html += `<div style="background:var(--bg); padding:15px; border-radius:10px; border-left:4px solid ${accent}; border:1px solid var(--border); margin-bottom:10px;">
                <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; margin-bottom:6px;">
                    <span style="background:${accent}; color:#fff; font-size:10px; font-weight:900; padding:3px 10px; border-radius:12px; letter-spacing:0.4px;">${typeLabel}</span>${grpBadge}
                    <div style="display:flex; align-items:center; gap:6px; min-width:0;">
                        <small style="color:var(--text-light); font-weight:bold; white-space:nowrap;">${timeStr}</small>
                        ${isAiWarn ? `<button onclick="window.dismissInboxAlert('${window.escapeHTML(window.jsStr(req.key))}')" title="Đã xử lý - dọn cảnh báo này" style="background:var(--border); border:none; border-radius:50%; width:24px; height:24px; cursor:pointer; color:var(--text-light); font-weight:900; flex-shrink:0;">✕</button>` : ''}
                    </div>
                </div>
                <div style="font-weight:900; color:var(--pink); margin-bottom:6px;">${window.escapeHTML(req.name)}</div>
                <div style="font-size:13px; word-break: break-word;">
                    <b>${isAiWarn ? 'Lỗi:' : 'Vấn đề:'}</b> <span style="color:${accent}; font-weight:bold;">${lyDoStr}</span><br>
                    ${isAiWarn ? '' : '<b>Mã tra cứu:</b> ' + safeSecret}
                    ${mapHtml}
                    ${devHtml}
                </div>
                ${isAiWarn ? '' : `<button class="btn-royal" style="background:#FF9800; margin-top:10px; padding:10px; font-size:12px;" onclick="window.replySupport('${window.escapeHTML(window.jsStr(req.key))}', '${window.escapeHTML(window.jsStr(req.name))}', '${window.escapeHTML(window.jsStr(req.secret))}')">✍️ SOẠN PHẢN HỒI</button>`}
            </div>`; 
        });
        const inboxEl = document.getElementById('admin-inbox-list'); 
        if (inboxEl) inboxEl.innerHTML = hasReq ? html : '<div style="text-align:center; color:var(--text-light); padding:20px;">📭 Không có yêu cầu hỗ trợ nào.</div>';
    });
};
// ==========================================
// HỆ THỐNG ĐIỂM DANH TUẦN BẤT TẬN (BẢN V3.0 - CÓ CÓ PHÉP, THỐNG KÊ & QUÉT QR)
// ==========================================

// 1. TẢI DANH SÁCH CÁC TUẦN
window.loadAttendanceSessions = () => {
    if (!window.session || (!window.isAdminLevel() && window.session.role !== 'gv')) return;
    const btnAdd = document.getElementById('btn-add-week');
    if (btnAdd) btnAdd.classList.remove('hidden');

    if (window._attWeeksRef) { try { window._attWeeksRef.off(); } catch(e){} }
    window._attWeeksRef = window.db.ref('attendance_weeks');
    window._attWeeksRef.on('value', snap => {
        const weeks = snap.val() || {};
        let html = '', arr = [];
        for(let id in weeks) arr.push({ id, ...weeks[id] });
        arr.sort((a, b) => a.time - b.time);

        arr.forEach(w => {
            const isLocked = w.isLocked;
            const statusColor = isLocked ? '#4CAF50' : '#FF9800'; 
            const statusText = isLocked ? '✅ Đã Chốt' : '⏳ Đang Mở';
            const activeClass = window.currentAttSession === w.id ? `box-shadow: 0 0 0 3px ${statusColor}50; transform: scale(1.05);` : '';
            
            html += `<div class="card shadow-lux flex-center" onclick="window.openAttendanceWeek('${window.escapeHTML(window.jsStr(w.id))}', '${window.escapeHTML(window.jsStr(w.name))}')" style="padding:15px 5px; cursor:pointer; min-height:85px; text-align:center; transition:0.3s; border-top: 4px solid ${statusColor}; ${activeClass}">
                    <b style="font-size:13px; color:var(--text);">${window.escapeHTML(w.name).toUpperCase()}</b>
                    <small style="font-size:11px; color:var(--text-light); margin: 4px 0;">${w.date}</small>
                    <span style="font-size:10px; font-weight:bold; color:${statusColor}; background:${statusColor}20; padding:4px 8px; border-radius:10px;">${statusText}</span>
                </div>`;
        });
        const listEl = document.getElementById('attendance-week-list');
        if (listEl) listEl.innerHTML = html || '<p style="grid-column:1/-1; text-align:center; color:#888;">Bấm <b>➕ THÊM TUẦN</b> để bắt đầu!</p>';
    });
};

// 2. MỞ BẢNG TẠO TUẦN MỚI GIAO DIỆN XỊN
window.createNewWeek = () => {
    window.db.ref('attendance_weeks').once('value').then(snap => {
        const nextNum = snap.numChildren() + 1;
        const input = document.getElementById('new-week-name-input');
        if (input) input.value = "Tuần " + nextNum; // Tự động gợi ý tên Tuần tiếp theo
        window.toggleModal('create-week-modal', true);
    });
};

// 2.5. XÁC NHẬN TẠO TUẦN VÀ LƯU VÀO FIREBASE
window.confirmCreateWeek = () => {
    const input = document.getElementById('new-week-name-input');
    const name = input ? input.value.trim() : '';
    
    if (!name) return window.showCustomAlert("THIẾU THÔNG TIN", "chưa nhập tên tuần học kìa!", "⚠️");

    const btn = document.querySelector('#create-week-modal .btn-royal');
    const oldText = btn.innerText;
    btn.innerText = "⏳ ĐANG TẠO...";
    btn.disabled = true;

    const now = new Date(window.now());
    const dateStr = now.getDate() + '/' + (now.getMonth() + 1);
    const weekId = 'week_' + Date.now();

    window.db.ref('attendance_weeks/' + weekId).set({
        name: name, 
        date: dateStr, 
        time: window.now(), 
        isLocked: false
    }).then(() => {
        if(typeof window.showToast === 'function') window.showToast("✅ Đã tạo " + name);
        window.toggleModal('create-week-modal', false);
        window.openAttendanceWeek(weekId, name);
    }).catch(err => {
        window.showCustomAlert("LỖI HỆ THỐNG", err.message, "❌");
    }).finally(() => {
        btn.innerText = oldText;
        btn.disabled = false;
    });
};

// 3. XEM CHI TIẾT (TÍCH HỢP NÚT VÀNG NGHỈ CÓ PHÉP)
window.openAttendanceWeek = (id, name) => {
    window.currentAttSession = id;
    document.getElementById('attendance-detail-zone').classList.remove('hidden');
    window.loadAttendanceSessions(); 

    if (window._attWeekInfoRef) { try { window._attWeekInfoRef.off(); } catch(e){} }
    window._attWeekInfoRef = window.db.ref('attendance_weeks/' + id);
    window._attWeekInfoRef.on('value', s => {
        const info = s.val();
        if(!info) return;
        window.isAttSessionLocked = info.isLocked || false;
        const btnLock = document.getElementById('btn-lock-session');
        const btnDel = document.getElementById('btn-delete-session');

        if (btnLock) {
            btnLock.classList.remove('hidden');
            btnLock.innerHTML = window.isAttSessionLocked ? (window.isAdminLevel() ? "🔓 MỞ KHÓA" : "🔒 ĐÃ CHỐT") : "🔒 CHỐT SỔ";
            btnLock.style.background = window.isAttSessionLocked ? (window.isAdminLevel() ? "#4CAF50" : "#888") : "#FF9800";
        }
        if (btnDel) {
            if (window.isAdminLevel() || (!window.isAttSessionLocked && window.session.role === 'gv')) btnDel.classList.remove('hidden');
            else btnDel.classList.add('hidden'); 
        }
    });

    if (window._attDataRef) { try { window._attDataRef.off(); } catch(e){} }
    window._attDataRef = window.db.ref('attendance_data/' + id);
    window._attDataRef.on('value', sData => {
        const data = sData.val() || {};
        window.db.ref('users').once('value').then(sUsers => {
            const users = sUsers.val() || {};
            let hsList = [];
            for (let uid in users) if (users[uid].role === 'hs') hsList.push({ id: uid, name: users[uid].name, status: data[uid] });
            
            let total = hsList.length, marked = 0;
            window.currentUnmarkedNames = []; 

            hsList.forEach(hs => { 
                if (hs.status) marked++; else window.currentUnmarkedNames.push(hs.name);
            });

            hsList.sort((a, b) => a.name.localeCompare(b.name));

            let html = '';
            hsList.forEach(hs => {
                let stTxt = '<span style="color:#888; font-size:13px; font-weight:bold;"><i class="fas fa-minus-circle"></i> CHƯA ĐIỂM DANH</span>';
                let bgRow = '';

                if (hs.status === 'co_mat') { 
                    stTxt = '<span style="color:#4CAF50; font-size:14px; font-weight:bold;"><i class="fas fa-check-circle"></i> CÓ MẶT</span>'; 
                    bgRow = 'background: rgba(76,175,80,0.1); border-left: 5px solid #4CAF50;'; 
                } else if (hs.status === 'nghi_phep') { 
                    stTxt = '<span style="color:#FF9800; font-size:14px; font-weight:bold;"><i class="fas fa-exclamation-circle"></i> CÓ PHÉP</span>'; 
                    bgRow = 'background: rgba(255,152,0,0.1); border-left: 5px solid #FF9800;'; 
                } else if (hs.status === 'nghi') { 
                    stTxt = '<span style="color:#dc3545; font-size:14px; font-weight:bold;"><i class="fas fa-times-circle"></i> KHÔNG PHÉP</span>'; 
                    bgRow = 'background: rgba(220,53,69,0.1); border-left: 5px solid #dc3545;'; 
                }

                html += `<tr onclick="window.openMarkMenu('${window.escapeHTML(window.jsStr(hs.id))}', '${window.escapeHTML(window.jsStr(hs.name))}')" style="cursor:pointer; ${bgRow} transition:all 0.3s ease;">
                    <td colspan="2" style="padding: 15px; border-bottom: 1px solid var(--border);">
                        <div style="display:flex; justify-content:space-between; align-items:center;">
                            <div style="text-align: left;">
                                <b style="font-size: 16px; color: var(--pink);">${window.escapeHTML(hs.name)}</b>
                                <div style="margin-top: 6px;">${stTxt}</div>
                            </div><div style="font-size:18px; color:#ccc;"><i class="fas fa-chevron-right"></i></div>
                        </div></td></tr>`;
            });
            document.getElementById('attendance-body').innerHTML = html;

            const titleEl = document.getElementById('att-current-week-title');
            if (titleEl) {
                let progColor = (marked === total && total > 0) ? '#4CAF50' : '#FF9800';
                titleEl.innerHTML = `ĐANG XEM: ${window.escapeHTML(name).toUpperCase()} <br>
                    <span style="font-size:12px; color:${progColor}; background:${progColor}20; padding:4px 12px; border-radius:12px; display:inline-block; margin-top:8px; border:1px solid ${progColor}50; font-weight:bold;">
                        Tiến độ: ${marked} / ${total}
                    </span>`;
            }
        });
    });
};

window.openMarkMenu = (uid, name) => {
    if (window.isAttSessionLocked && !window.isAdminLevel()) {
        return window.showCustomAlert("BẢNG ĐÃ KHÓA 🔒", "Tuần này đã niêm phong. Vui lòng báo Boss để sửa!", "🚫");
    }
    window.currentAttTarget = uid;
    document.getElementById('att-target-name').innerText = name + " (" + uid.toUpperCase() + ")";
    window.toggleModal('attendance-action-modal', true);
};

window.saveAttendance = (status) => {
    const sid = window.currentAttSession;
    const uid = window.currentAttTarget;
    if (!sid || !uid) return;
    const nameDisp = document.getElementById('att-target-name');
    nameDisp.innerText = "⏳ Đang đồng bộ...";

    const ref = window.db.ref(`attendance_data/${sid}/${uid}`);
    ((status === 'clear') ? ref.remove() : ref.set(status)).then(() => {
        window.toggleModal('attendance-action-modal', false);
        if(typeof window.showToast === 'function') window.showToast("✅ Đã lưu trạng thái!");
    }).catch(err => {
        window.toggleModal('attendance-action-modal', false);
        window.showCustomAlert("🚨 LỖI FIREBASE: " + err.message);
    });
};


// ==========================================
// 5. CHỐT / MỞ KHÓA (BẢN GIAO DIỆN XỊN CHỐNG HACK)
// ==========================================
window.toggleSessionLock = () => {
    if (window.isAttSessionLocked && !window.isAdminLevel()) {
        return window.showCustomAlert("KHÔNG CÓ QUYỀN 🔒", "Chỉ Boss tối cao mới có chìa khóa mở bảng này!", "🚨");
    }

    const sid = window.currentAttSession;
    if (!sid) return;

    const newStatus = !window.isAttSessionLocked;

    if (newStatus && window.currentUnmarkedNames && window.currentUnmarkedNames.length > 0) {
        let len = window.currentUnmarkedNames.length;
        window.showCustomConfirm("⚠️ PHÁT HIỆN BỎ SÓT", `Còn ${len} học sinh CHƯA điểm danh. Bạn có chắc chắn muốn bỏ qua và CHỐT SỔ luôn không?`, () => {
            window.db.ref('attendance_weeks/' + sid).update({ isLocked: true }).then(() => {
                if(typeof window.showToast === 'function') window.showToast("🔒 Đã chốt sổ thành công!");
            });
        });
        return; 
    }

    const title = newStatus ? "🔒 CHỐT SỔ" : "🔓 MỞ KHÓA";
    const msg = newStatus ? "Tuyệt vời! Đã điểm danh đủ. Bạn muốn NIÊM PHONG tuần này chứ?" : "Xác nhận MỞ KHÓA để giáo viên có thể sửa đổi dữ liệu?";
    window.showCustomConfirm(title, msg, () => {
        window.db.ref('attendance_weeks/' + sid).update({ isLocked: newStatus }).then(() => {
            if(typeof window.showToast === 'function') window.showToast(newStatus ? "🔒 Đã chốt sổ!" : "🔓 Đã mở khóa!");
        });
    });
};

window.deleteCurrentWeek = () => {
    const sid = window.currentAttSession;
    if (!sid) return;

    if (window.isAttSessionLocked && !window.isAdminLevel()) {
        return window.showCustomAlert("CẢNH BÁO BẢO MẬT 🔒", "Bảng đã khóa, chỉ Boss mới được quyền xóa!", "🚨");
    }

    window.showCustomConfirm("🗑️ XÓA TUẦN HỌC", "Bạn có chắc chắn muốn XÓA TOÀN BỘ điểm danh của tuần này? Hành động này không thể khôi phục!", () => {
        window.db.ref('attendance_data/' + sid).remove();
        window.db.ref('attendance_weeks/' + sid).remove().then(() => {
            document.getElementById('attendance-detail-zone').classList.add('hidden');
            window.currentAttSession = null;
            if(typeof window.showToast === 'function') window.showToast("✅ Đã xóa tuần học!");
        });
    });
};

// ==========================================
// TÍNH NĂNG 2: THỐNG KÊ (BẢN NÂNG CẤP THẺ BÁO CÁO)
// ==========================================
window.openAttendanceStats = () => {
    window.toggleModal('attendance-stats-modal', true);
    document.getElementById('att-stats-body').innerHTML = '<div style="text-align:center; padding:20px; color:#888;">⏳ Đang thu thập dữ liệu...</div>';
    
    window.db.ref('users').once('value').then(sUsers => {
        const users = sUsers.val() || {};
        let hsStats = {};
        for (let uid in users) if (users[uid].role === 'hs') hsStats[uid] = { name: users[uid].name, uid: uid, cm: 0, cp: 0, kp: 0 };
        
        window.db.ref('attendance_data').once('value').then(sData => {
            const allWeeks = sData.val() || {};
            for (let weekId in allWeeks) {
                for (let uid in allWeeks[weekId]) {
                    if (hsStats[uid]) {
                        if (allWeeks[weekId][uid] === 'co_mat') hsStats[uid].cm++;
                        if (allWeeks[weekId][uid] === 'nghi_phep') hsStats[uid].cp++;
                        if (allWeeks[weekId][uid] === 'nghi') hsStats[uid].kp++;
                    }
                }
            }
            
            let arr = Object.values(hsStats);
            // Sắp xếp: Đứa nào cúp học nhiều bị tóm lên đầu bảng
            arr.sort((a, b) => b.kp - a.kp || b.cp - a.cp || a.name.localeCompare(b.name)); 
            
            let html = '';
            arr.forEach(hs => {
                let total = hs.cm + hs.cp + hs.kp;
                // Tính % đi học (Nếu chưa có dữ liệu thì mặc định 0%)
                let percent = total === 0 ? 0 : Math.round((hs.cm / total) * 100);
                
                let warningBorder = hs.kp >= 3 ? 'border-left: 5px solid #dc3545;' : 'border-left: 5px solid #4CAF50;';
                let warningBadge = hs.kp >= 3 ? '<span style="color:#dc3545; font-size:10px; font-weight:bold; background:rgba(220,53,69,0.1); padding:4px 8px; border-radius:10px;">⚠️ CẢNH CÁO</span>' : '<span style="color:#4CAF50; font-size:10px; font-weight:bold; background:rgba(76,175,80,0.1); padding:4px 8px; border-radius:10px;">✨ TỐT</span>';
                
                html += `
                <div class="card shadow-lux" style="padding:15px; margin-bottom:0; text-align:left; background:var(--card); ${warningBorder} border-radius:15px;">
                    <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:10px;">
                        <div>
                            <b style="font-size:16px; color:var(--pink);">${window.escapeHTML(hs.name)}</b>
                            <div style="font-size:11px; color:var(--text-light); margin-top:2px;">ID: ${window.escapeHTML(String(hs.uid).toUpperCase())}</div>
                        </div>
                        <div>${warningBadge}</div>
                    </div>
                    
                    <div style="background:var(--border); width:100%; height:6px; border-radius:3px; overflow:hidden; margin-bottom:12px;">
                        <div style="width:${percent}%; background:${hs.kp >= 3 ? '#dc3545' : '#4CAF50'}; height:100%; transition:1s;"></div>
                    </div>
                    
                    <div style="display:flex; justify-content:space-between; font-size:11px; font-weight:bold; text-align:center;">
                        <div style="flex:1; background:rgba(76,175,80,0.05); padding:8px 5px; border-radius:10px;"><div style="color:#4CAF50; font-size:18px; margin-bottom:3px;">${hs.cm}</div>CÓ MẶT</div>
                        <div style="flex:1; background:rgba(255,152,0,0.05); padding:8px 5px; border-radius:10px; margin:0 5px;"><div style="color:#FF9800; font-size:18px; margin-bottom:3px;">${hs.cp}</div>CÓ PHÉP</div>
                        <div style="flex:1; background:rgba(220,53,69,0.05); padding:8px 5px; border-radius:10px;"><div style="color:#dc3545; font-size:18px; margin-bottom:3px;">${hs.kp}</div>KHÔNG PHÉP</div>
                    </div>
                </div>`;
            });
            
            document.getElementById('att-stats-body').innerHTML = html || '<div style="text-align:center; color:#888;">Chưa có dữ liệu học sinh.</div>';
        });
    });
};
// ==========================================
// TÍNH NĂNG 4: MÁY QUÉT QR CODE ĐIỂM DANH (BẢN VÁ LỖI XUYÊN KHÔNG)
// ==========================================
window.openQRScanner = async () => {
    if (window.isAttSessionLocked && !window.isAdminLevel()) {
        return window.showCustomAlert("BẢNG ĐÃ KHÓA 🔒", "Tuần này đã niêm phong. Không thể quét thêm mã!", "🚫");
    }

    try { await window.loadHtml5Qrcode(); }
    catch (e) { return window.showCustomAlert('LỖI', 'Không tải được thư viện quét QR. Kiểm tra kết nối mạng!'); }

    window.toggleModal('qr-scanner-modal', true);
    
    if (typeof Html5QrcodeScanner === 'undefined') { window.showCustomAlert('LỖI', 'Thư viện quét QR chưa tải xong, vui lòng tải lại trang!'); return; }
    if(window.html5QrcodeScanner) window.html5QrcodeScanner.clear(); 
    window.html5QrcodeScanner = new Html5QrcodeScanner("qr-reader", { fps: 10, qrbox: {width: 250, height: 250} });
    
    window.html5QrcodeScanner.render((decodedText) => {
        const sid = window.currentAttSession;
        if(!sid) return;

        if (window.isAttSessionLocked && !window.isAdminLevel()) {
            window.closeQRScanner();
            return window.showCustomAlert("BẢNG ĐÃ CHỐT 🔒", "Bảng đã khóa, máy quét tự động ngắt!", "🚫");
        }
        
        let uid = decodedText.toLowerCase().trim();
        if (uid.includes('user=')) uid = uid.split('user=')[1].split('&')[0];
        
        window.db.ref(`attendance_data/${sid}/${uid}`).set('co_mat').then(() => {
            if(typeof window.showToast === 'function') window.showToast("🟢 Đã quét: " + uid.toUpperCase());
            new Audio('https://www.soundjay.com/buttons/beep-07.wav').play().catch(()=>{});
        });
    }, (err) => { });
};

window.closeQRScanner = () => {
    if(window.html5QrcodeScanner) window.html5QrcodeScanner.clear();
    window.toggleModal('qr-scanner-modal', false);
};
// =======================================================
// BẢN VÁ KHỚP HOÀN TOÀN VỚI HTML: rules-input & announce-target
// =======================================================
window.saveAnnouncement = () => {
    // 1. Nhắm trúng đích 2 ô dữ liệu theo đúng HTML của bạn
    const inputEl = document.getElementById('rules-input');
    const targetEl = document.getElementById('announce-target');
    
    // Kiểm tra an toàn bảo vệ hệ thống
    if (!inputEl) {
        return window.showCustomAlert("LỖI HỆ THỐNG 🚨", "Không tìm thấy ô nhập dữ liệu có id='rules-input'!", "❌");
    }
    
    // Lấy nội dung chữ và xóa khoảng trắng thừa
    const content = inputEl.value.trim();
    
    // 2. Bắt lỗi bỏ trống nội dung
    if (!content) {
        return window.showCustomAlert("NHẮC NHỞ ⚠️", "Vui lòng nhập nội dung thông báo trước khi ấn ĐĂNG!", "✏️");
    }
    
    // 3. Kiểm tra kết nối dữ liệu Firebase
    if (!window.db) {
        return window.showCustomAlert("LỖI KẾT NỐI 🚨", "Hệ thống cơ sở dữ liệu chưa sẵn sàng kết nối!", "❌");
    }
    
    // Đọc đối tượng nhận thông báo (all: Tất cả / hs: Học sinh / gv: Giáo viên)
    const targetGroup = targetEl ? targetEl.value : "all";
    
    // Tính toán thời gian thực tế
    const timestamp = typeof window.now === 'function' ? window.now() : new Date().getTime();
    
    // 4. Tiến hành đẩy dữ liệu lên Firebase Realtime Database
    window.db.ref('announcements').push().set({
        content: content,
        target: targetGroup, // Lưu thêm nhóm nhận thông báo cực kỳ tiện lợi
        timestamp: timestamp,
        sender: window.session?.name || "Ban Quản Trị",
        role: window.session?.role || "admin"
    }).then(() => {
        // Xóa sạch chữ trong ô nhập sau khi lưu thành công để sẵn sàng nhập bài mới
        inputEl.value = ""; 
        
        // Hiển thị thông báo thành công đẹp mắt
        if (typeof window.showToast === 'function') {
            window.showToast("🚀 Đã đăng và đồng bộ thông báo thành công!");
        } else {
            window.showCustomAlert("THÀNH CÔNG 🎉", "Thông báo mới đã được gửi lên hệ thống lớp học!", "✅");
        }
    }).catch((error) => {
        window.showCustomAlert("LỖI LƯU DỮ LIỆU 🚨", "Không thể gửi dữ liệu lên Firebase: " + error.message, "❌");
    });
};
// =========================================================
// BẢN VÁ: ĐỊNH NGHĨA HÀM TÌM KIẾM KẾT NỐI THÀNH VIÊN
// =========================================================
window.searchConnectUser = () => {
    // 1. Lấy ô nhập ID bạn bè
    const inputEl = document.getElementById('connect-search-id');
    if (!inputEl) return;
    
    const uid = inputEl.value.trim().toLowerCase();
    
    // 2. Kiểm tra dữ liệu đầu vào
    if (!uid) {
        return window.showCustomAlert("THIẾU ID ⚠️", "Vui lòng nhập ID bạn bè trước khi tìm kiếm!", "✏️");
    }
    
    // 3. Kiểm tra trạng thái kết nối Firebase
    if (!window.db) {
        return window.showCustomAlert("LỖI KẾT NỐI 🚨", "Hệ thống cơ sở dữ liệu chưa sẵn sàng!", "❌");
    }
    
    // 4. Truy vấn lên Firebase Realtime Database để kiểm tra ID thành viên
    window.db.ref('users/' + uid).once('value').then(snapshot => {
        if (snapshot.exists()) {
            // Nếu tìm thấy người dùng, tiến hành mở Hồ sơ cá nhân của họ
            if (typeof window.openUserProfile === 'function') {
                window.openUserProfile(uid);
            } else {
                window.showCustomAlert("HỆ THỐNG LỖI 🚨", "Hàm xem hồ sơ cá nhân (openUserProfile) chưa được định nghĩa!", "⚙️");
            }
        } else {
            // Nếu không tồn tại ID này trong nhánh 'users'
            window.showCustomAlert("KHÔNG TÌM THẤY ❌", "Không tìm thấy thành viên nào có ID: " + uid.toUpperCase(), "🔍");
        }
    }).catch(err => {
        window.showCustomAlert("LỖI ĐỌC DỮ LIỆU 🚨", err.message, "❌");
    });
};
// =========================================================================
// BẢN VÁ LÕI NÂNG CẤP: TÀNG HÌNH TOÀN DIỆN (CHAT & TRUNG TÂM GIÁM SÁT)
// =========================================================================
(() => {
    // Đợi hệ thống chuẩn bị vào ứng dụng để cài bộ chặn ngầm
    if (typeof window.enterApp === 'function') {
        const originalEnterApp = window.enterApp;
        
        window.enterApp = function() {
            // Kiểm tra kết nối Firebase Realtime Database
            if (window.db && !window.db.ref.isPatched) {
                const originalRef = window.db.ref;
                
                // Kích hoạt bộ đánh chặn thông minh trên tất cả các đường dẫn dữ liệu
                window.db.ref = function(path) {
                    const actualRef = originalRef.apply(this, arguments);
                    if (!path) return actualRef;
                    
                    // Tạo một lớp bảo vệ bọc quanh Reference gốc của Firebase
                    const protectedRef = Object.create(actualRef);
                    
                    // Hàm xử lý chặn và tàng hình dữ liệu khi Admin bật Coi Trộm
                    const createSpyInterceptor = (methodName, originalMethod) => {
                        return function() {
                            // Chỉ kích hoạt khi chế độ Coi Trộm đang BẬT (window.isSpying === true)
                            if (window.isSpying) {
                                const lowerPath = path.toLowerCase();
                                
                                if (
                                    lowerPath.includes('typing/') ||       // Chặn báo trạng thái "đang gõ chữ..."
                                    lowerPath.includes('unread/') ||       // Chặn lệnh xóa chữ "Chưa đọc" nhóm và cá nhân
                                    lowerPath.includes('chat_streaks/') || // Chặn cập nhật chuỗi ngày nhắn tin liên tục
                                    lowerPath.includes('tracking/')        // 🚨 CHẶN ĐẨY ĐỊNH VỊ & TRẠNG THÁI LÊN TRUNG TÂM GIÁM SÁT
                                ) {
                                    console.log(`🕵️ [Spy Mode - Giám Sát] Đã chặn gửi vị trí/dấu vết tại nhánh: ${path}`);
                                    return Promise.resolve(); // Trả về thành công giả lập để app chạy mượt, không gây treo app
                                }
                            }
                            // Nếu tắt coi trộm, hệ thống cập nhật định vị và trạng thái như bình thường
                            return originalMethod.apply(actualRef, arguments);
                        };
                    };
                    
                    // Ghi đè 3 phương thức cập nhật dữ liệu lên Firebase
                    protectedRef.set = createSpyInterceptor('set', actualRef.set);
                    protectedRef.update = createSpyInterceptor('update', actualRef.update);
                    protectedRef.remove = createSpyInterceptor('remove', actualRef.remove);
                    
                    return protectedRef;
                };
                
                window.db.ref.isPatched = true;
                console.log("🚀 LỚP HỌC CÔNG GIÁO: Đã tích hợp Tàng hình Trung tâm giám sát thành công!");
            }
            
            // Tiếp tục chạy hàm vào app gốc
            return originalEnterApp.apply(this, arguments);
        };
    }
})();
// Tự động kiểm tra trạng thái đồng ý nội quy khi tải trang
document.addEventListener('DOMContentLoaded', () => {
    const isAgreed = localStorage.getItem('rulesAgreed');
    const chk = document.getElementById('agree-rules');
    if (chk && isAgreed === 'true') {
        chk.checked = true;
    }
});
// =========================================================
// SỬA LỖI LOGIC ẨN NGHIÊM TRỌNG (ĐÃ GỠ BỎ):
// Trước đây tại vị trí này có 1 khối code định nghĩa LẠI các hàm
// onChatInput, sendGlobalChat, sendPrivateChat.
// Vì file chạy từ trên xuống, khối này GHI ĐÈ lên các hàm thật ở Phần 9:
//   - sendPrivateChat bị thay bằng hàm rỗng (chỉ console.log)
//     => Chat Riêng bấm gửi không có tác dụng gì.
//   - sendGlobalChat bị thay bằng bản ghi vào SAI nhánh 'chats/global'
//     (app đọc từ 'chat/global_<làng>') và sai tên trường (uid/timestamp
//     thay vì id/time) => tin nhắn gửi đi "mất tích", không hiển thị.
//   - onChatInput bị thay bằng console.log => mất báo "đang gõ...".
// Toàn bộ khối lỗi đã được xóa để các hàm thật hoạt động trở lại.
// =========================================================

// =========================================================
// NÂNG CẤP QUYỀN ĐIỂM, ĐÓNG TIỀN VÀ CHAT RIÊNG
// Các kiểm tra phía client này phải đi cùng Firebase Rules.
// =========================================================
window.requireRole = (roles, actionName) => {
    if (!window.session || !window.db || !roles.includes(window.session.role)) {
        window.showCustomAlert('KHÔNG CÓ QUYỀN', `Bạn không được phép ${actionName || 'thực hiện thao tác này'}.`, '🔒');
        return false;
    }
    return true;
};

window.confirmSaveScore = async () => {
    if (!window.requireRole(['admin', 'ql', 'gv'], 'sửa điểm')) return;
    const id = document.getElementById('score-u-id')?.value.trim();
    const term = document.getElementById('score-term')?.value;
    const button = document.querySelector('#score-modal .btn-royal');
    const fields = ['score-m', 'score-15p', 'score-1t', 'score-thi'];
    const values = fields.map(field => Number(document.getElementById(field)?.value));
    if (!id || !['1', '2'].includes(term) || values.some(value => !Number.isFinite(value) || value < 0 || value > 10)) {
        return window.showCustomAlert('ĐIỂM KHÔNG HỢP LỆ', 'Mỗi điểm phải là số từ 0 đến 10.', '⚠️');
    }
    if (button?.disabled) return;
    if (button) { button.disabled = true; button.textContent = 'ĐANG LƯU...'; }
    const score = { m: values[0], p: values[1], t: values[2], thi: values[3], hk: document.getElementById('score-conduct')?.value || 'Tốt', updatedBy: window.session.id, updatedAt: firebase.database.ServerValue.TIMESTAMP };
    try {
        await window.db.ref(`grades/${id}/hk${term}`).set(score);
        const _targetName = (window.allUsersMap && window.allUsersMap[id] && window.allUsersMap[id].name) ? window.allUsersMap[id].name : (document.getElementById('score-student-name')?.textContent || id);
        await window.db.ref('grade_logs').push({
            by_id: window.session.id,
            by_name: window.session.name,
            target_id: id,
            target_name: _targetName,
            term: term,
            score,
            time: firebase.database.ServerValue.TIMESTAMP
        });
        window.toggleModal('score-modal', false);
        window.showCustomAlert('ĐÃ LƯU ĐIỂM', 'Điểm và lịch sử chỉnh sửa đã được cập nhật.', '✅');
    } catch (error) {
        window.showCustomAlert('KHÔNG THỂ LƯU', error.message || 'Vui lòng kiểm tra kết nối và quyền Firebase.', '❌');
    } finally {
        if (button) { button.disabled = false; button.textContent = 'LƯU ĐIỂM'; }
    }
};

// ==========================================
// TAB ĐÓNG TIỀN - v3: render tăng tiến (mượt) + đồng bộ realtime với database
// ==========================================
window.paymentRef = null;
window.paymentState = {
    students: [], payments: {}, filter: 'all', search: '',
    pending: {},        // studentId -> true khi đang ghi lên database
    renderedIds: [],    // thứ tự các dòng đang hiển thị (để biết khi nào cần dựng lại)
    undo: null, undoTimer: null
};

window.loadPayments = () => {
    if (!window.requireRole(['admin', 'ql', 'gv'], 'xem danh sách đóng tiền')) return;
    const list = document.getElementById('payment-student-list');
    if (!list) return;
    if (window.paymentRef) { window.paymentRef.off(); window.paymentRef = null; }
    Promise.all([window.db.ref('users').once('value'), window.db.ref('payments').once('value')]).then(([usersSnap, paymentsSnap]) => {
        const users = usersSnap.val() || {};
        window.paymentState.payments = paymentsSnap.val() || {};
        window.paymentState.students = Object.entries(users)
            .filter(([, u]) => u.role === 'hs')
            .map(([id, u]) => ({ id, name: u.name || id, avatar: u.avatar || '' }))
            .sort((a, b) => String(a.name).localeCompare(String(b.name), 'vi'));
        window.paymentState.renderedIds = [];
        window.renderPayments();

        // Đồng bộ realtime: chỉ vá đúng dòng thay đổi, không dựng lại cả danh sách
        window.paymentRef = window.db.ref('payments');
        const applyRemote = snap => {
            const id = snap.key;
            if (window.paymentState.pending[id]) return; // đang chờ ghi của chính mình
            window.paymentState.payments[id] = snap.val();
            window.syncPaymentRow(id);
        };
        window.paymentRef.on('child_added', applyRemote);
        window.paymentRef.on('child_changed', applyRemote);
        window.paymentRef.on('child_removed', snap => {
            if (window.paymentState.pending[snap.key]) return;
            delete window.paymentState.payments[snap.key];
            window.syncPaymentRow(snap.key);
        });
    }).catch(error => { list.innerHTML = `<div class="card payment-error">Không tải được dữ liệu: ${window.escapeHTML(error.message)}</div>`; });
};

// --- Thống kê + thanh tiến trình (rẻ, gọi mỗi lần đổi trạng thái) ---
window.renderPaymentStats = () => {
    const { students, payments } = window.paymentState;
    const total = students.length;
    const paidCount = students.filter(s => payments[s.id]?.status === 'paid').length;
    const pct = total ? Math.round(paidCount * 100 / total) : 0;
    const setTxt = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
    setTxt('pay-total', total);
    setTxt('pay-paid', paidCount);
    setTxt('pay-unpaid', total - paidCount);
    const bar = document.getElementById('pay-progress-bar'); if (bar) bar.style.width = pct + '%';
    setTxt('pay-progress-lbl', pct + '% đã hoàn tất');
};

window.paymentMetaHTML = (rec) => {
    if (!rec || !rec.updatedByName || !rec.updatedAt) return '';
    const d = new Date(rec.updatedAt);
    const hh = String(d.getHours()).padStart(2, '0'), mm = String(d.getMinutes()).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0'), mo = String(d.getMonth() + 1).padStart(2, '0');
    return `${window.escapeHTML(rec.updatedByName)} • ${dd}/${mo} ${hh}:${mm}`;
};

window.paymentVisibleIds = () => {
    const { students, payments, filter, search } = window.paymentState;
    const q = (search || '').toLowerCase().trim();
    return students.filter(s => {
        const p = payments[s.id]?.status === 'paid';
        if (filter === 'paid' && !p) return false;
        if (filter === 'unpaid' && p) return false;
        if (q && !(s.name.toLowerCase().includes(q) || s.id.toLowerCase().includes(q))) return false;
        return true;
    }).map(s => s.id);
};

// Vá 1 dòng tại chỗ — không đụng tới các dòng khác (giữ scroll, không nháy)
window.syncPaymentRow = (studentId) => {
    window.renderPaymentStats();
    const row = document.getElementById('payment-' + studentId);
    if (!row) {
        // Dòng chưa hiển thị nhưng bộ lọc có thể vừa đổi -> dựng lại danh sách
        if (window.paymentVisibleIds().includes(studentId)) window.renderPayments(true);
        return;
    }
    const rec = window.paymentState.payments[studentId] || {};
    const paid = rec.status === 'paid';
    row.classList.toggle('is-paid', paid);
    row.classList.remove('is-flash'); void row.offsetWidth; row.classList.add('is-flash');
    const btn = row.querySelector('.pay-toggle');
    if (btn) {
        btn.classList.toggle('paid', paid);
        btn.textContent = paid ? '✓ ĐÃ ĐÓNG' : '⏳ CHƯA ĐÓNG';
        btn.disabled = !!window.paymentState.pending[studentId];
    }
    const metaText = window.paymentMetaHTML(rec);
    let meta = row.querySelector('.payment-meta');
    if (metaText) {
        if (!meta) {
            meta = document.createElement('div');
            meta.className = 'payment-meta';
            row.querySelector('.payment-student')?.appendChild(meta);
        }
        meta.innerHTML = metaText;
    } else if (meta) meta.remove();

    // Nếu đang lọc và dòng này không còn hợp lệ -> bỏ khỏi danh sách một cách mượt
    if (window.paymentState.filter !== 'all' && !window.paymentVisibleIds().includes(studentId)) {
        row.style.transition = 'opacity .25s ease, transform .25s ease';
        row.style.opacity = '0';
        row.style.transform = 'translateX(12px)';
        setTimeout(() => window.renderPayments(true), 250);
    }
};

window.renderPayments = (force) => {
    const list = document.getElementById('payment-student-list');
    if (!list) return;
    window.renderPaymentStats();

    const ids = window.paymentVisibleIds();
    const same = !force && ids.length === window.paymentState.renderedIds.length
        && ids.every((id, i) => id === window.paymentState.renderedIds[i])
        && list.querySelector('.payment-row');
    if (same) { ids.forEach(id => window.syncPaymentRowQuiet(id)); return; }

    window.paymentState.renderedIds = ids;
    if (!ids.length) { list.innerHTML = '<div class="card payment-empty">Không có học sinh nào phù hợp.</div>'; return; }

    const byId = {};
    window.paymentState.students.forEach(s => { byId[s.id] = s; });
    list.innerHTML = ids.map(id => {
        const s = byId[id];
        const rec = window.paymentState.payments[id] || {};
        const paid = rec.status === 'paid';
        const initial = (s.name || s.id).trim().charAt(0);
        const metaText = window.paymentMetaHTML(rec);
        const meta = metaText ? `<div class="payment-meta">${metaText}</div>` : '';
        const sid = window.escapeHTML(s.id);
        return `<article class="payment-row ${paid ? 'is-paid' : ''}" id="payment-${sid}">
          <div class="payment-avatar">${window.escapeHTML(initial)}</div>
          <div class="payment-student">
            <strong>${window.escapeHTML(s.name)}</strong>
            <small>ID: ${sid.toUpperCase()}</small>
            ${meta}
          </div>
          <button class="pay-toggle ${paid ? 'paid' : ''}" onclick="window.requestPaymentToggle('${window.escapeHTML(window.jsStr(s.id))}')">
            ${paid ? '✓ ĐÃ ĐÓNG' : '⏳ CHƯA ĐÓNG'}
          </button>
        </article>`;
    }).join('');
};

// Cập nhật dòng mà không chạy hiệu ứng flash (dùng khi render lại danh sách cũ)
window.syncPaymentRowQuiet = (studentId) => {
    const row = document.getElementById('payment-' + studentId);
    if (!row) return;
    const rec = window.paymentState.payments[studentId] || {};
    const paid = rec.status === 'paid';
    row.classList.toggle('is-paid', paid);
    const btn = row.querySelector('.pay-toggle');
    if (btn) {
        btn.classList.toggle('paid', paid);
        btn.textContent = paid ? '✓ ĐÃ ĐÓNG' : '⏳ CHƯA ĐÓNG';
        btn.disabled = !!window.paymentState.pending[studentId];
    }
};

window.setPayFilter = (f) => {
    window.paymentState.filter = f;
    document.querySelectorAll('.pay-chip').forEach(c => c.classList.toggle('active', c.dataset.filter === f));
    window.renderPayments(true);
};
window.filterPayments = () => {
    const el = document.getElementById('pay-search');
    window.paymentState.search = el ? el.value : '';
    clearTimeout(window.paymentState._searchTimer);
    window.paymentState._searchTimer = setTimeout(() => window.renderPayments(true), 120);
};

// Toast nhẹ thay cho hộp thoại chặn — phản hồi tức thì, tự ẩn
window.showPayToast = (msg, ok) => {
    const toast = document.getElementById('pay-undo-toast');
    const label = document.getElementById('pay-undo-msg');
    if (!toast || !label) return;
    label.textContent = msg;
    toast.classList.remove('hidden');
    toast.classList.toggle('is-error', ok === false);
    toast.querySelectorAll('.pay-undo-btn').forEach(b => b.classList.add('hidden'));
    clearTimeout(window.paymentState._toastTimer);
    window.paymentState._toastTimer = setTimeout(() => toast.classList.add('hidden'), 1800);
};

// Xác nhận trước khi đổi (không dùng mã PIN)
window.requestPaymentToggle = (studentId) => {
    if (!window.requireRole(['admin', 'ql', 'gv'], 'cập nhật đóng tiền')) return;
    if (window.paymentState.pending[studentId]) return;
    const s = window.paymentState.students.find(x => x.id === studentId);
    if (!s) return;
    const wasPaid = window.paymentState.payments[studentId]?.status === 'paid';
    const nextPaid = !wasPaid;
    const msg = nextPaid
        ? `Xác nhận đánh dấu\n\n"${s.name}"\n\nlà ĐÃ ĐÓNG TIỀN?`
        : `Chuyển "${s.name}" về\nCHƯA ĐÓNG TIỀN?`;
    const title = nextPaid ? 'XÁC NHẬN ĐÃ ĐÓNG' : 'XÁC NHẬN CHƯA ĐÓNG';

    const doCommit = () => window.commitPayment(studentId, nextPaid, wasPaid, { pinType: 'none', pinCode: '' });
    if (typeof window.showCustomConfirm === 'function') {
        window.showCustomConfirm(title, msg, doCommit);
    } else if (window.confirm(msg)) {
        doCommit();
    }
};


// Giữ tương thích: các hàm undo cũ vô hiệu hoá (không còn dùng)
window.showUndoToast = () => {};
window.hideUndoToast = () => {
    const toast = document.getElementById('pay-undo-toast');
    if (toast) toast.classList.add('hidden');
};
window.undoPayment = () => {};

window.clearPaymentPinCache = () => {};

// Vá memory leak: rời tab thì tắt listener
window.unloadPayments = () => {
    if (window.paymentRef) { window.paymentRef.off(); window.paymentRef = null; }
    window.paymentState.pending = {};
    window.hideUndoToast();
};


window.loadMyNicknames = () => {
    if (!window.session) return;
    window.db.ref(`nicknames/${window.session.id}`).on('value', snap => { window.myNicknames = snap.val() || {}; if (typeof window.renderRecentChats === 'function') window.renderRecentChats(); });
};
window.promptCurrentNickname = () => {
    const targetId = window.currentPrivateTarget;
    if (!targetId) return;
    const current = window.myNicknames?.[targetId] || window.currentPrivateTargetName || '';
    const nickname = window.prompt('Đặt biệt danh chỉ hiển thị với bạn:', current);
    if (nickname === null) return;
    const clean = nickname.trim().slice(0, 40);
    const ref = window.db.ref(`nicknames/${window.session.id}/${targetId}`);
    (clean ? ref.set(clean) : ref.remove()).then(() => {
        window.myNicknames[targetId] = clean;
        document.getElementById('private-chat-title').textContent = clean || window.currentPrivateTargetName;
        window.renderRecentChats();
    }).catch(error => window.showCustomAlert('LỖI BIỆT DANH', error.message, '❌'));
};

window.areFriends = async targetId => (await window.db.ref(`friends/${window.session.id}/${targetId}`).once('value')).val() === 'accepted';
window.canSendPrivateMessage = async targetId => {
    if (await window.areFriends(targetId)) return { allowed: true, friends: true };
    const snap = await window.db.ref(`chat/private/${window.currentPrivateConvo}`).once('value');
    let sent = 0, receivedAfterSend = false, firstSentAt = 0;
    snap.forEach(child => { const msg = child.val() || {}; const time = Number(msg.time) || 0; if (msg.id === window.session.id) { sent += 1; if (!firstSentAt || time < firstSentAt) firstSentAt = time; } else if (firstSentAt && time > firstSentAt) receivedAfterSend = true; });
    return { allowed: sent === 0 || receivedAfterSend, friends: false, opening: sent === 0 };
};
window.updateStrangerNotice = async targetId => {
    const notice = document.getElementById('stranger-message-notice');
    if (!notice) return;
    const state = await window.canSendPrivateMessage(targetId);
    notice.classList.toggle('hidden', state.friends);
    notice.textContent = state.allowed ? 'Chưa kết bạn: bạn được gửi một tin nhắn mở đầu.' : 'Đang chờ người này phản hồi. Bạn chưa thể gửi thêm tin nhắn.';
};

const legacyStartPrivateChat = window.checkAndStartPrivateChat;
window.checkAndStartPrivateChat = (targetId, targetName, allowPrivate) => {
    if (!allowPrivate && !window.isAdminLevel()) return window.showCustomAlert('NGƯỜI DÙNG ĐÃ TẮT CHAT', 'Không thể gửi tin nhắn riêng cho tài khoản này.', '🔕');
    window.currentPrivateTarget = targetId;
    window.currentPrivateTargetName = targetName;
    legacyStartPrivateChat(targetId, targetName, allowPrivate);
    const title = document.getElementById('private-chat-title');
    if (title) {
        const _rawDn = window.myNicknames?.[targetId] || targetName;
        const _dn = window.escapeHTML(_rawDn);
        title.innerHTML = `💬 ${_dn} <span onclick="window.setNickname('${window.escapeHTML(window.jsStr(targetId))}', '${window.escapeHTML(window.jsStr(_rawDn))}')" style="font-size:12px; cursor:pointer; color:var(--text-light); margin-left:5px;">✏️</span>`;
    }
    window.updateStrangerNotice(targetId).catch(() => {});
};

window.sendPrivateChat = async () => {
    const input = document.getElementById('private-chat-input');
    const text = input?.value.trim();
    const targetId = window.currentPrivateTarget;
    if (!text || !targetId || !window.session || !window.currentPrivateConvo) return;
    if (window.__sendingPrivate) return;
    window.__sendingPrivate = true;
    input.readOnly = true; // KHÔNG dùng disabled => bàn phím không bị đóng
    try {
        const permission = await window.canSendPrivateMessage(targetId);
        if (!permission.allowed) return window.showCustomAlert('ĐANG CHỜ PHẢN HỒI', 'Hai bạn chưa kết bạn. Hãy chờ người nhận trả lời tin nhắn mở đầu.', '🔒');
        const lockRef = window.db.ref(`stranger_message_locks/${window.currentPrivateConvo}/${window.session.id}`);
        if (!permission.friends && permission.opening) {
            const lock = await lockRef.transaction(current => current ? undefined : { time: firebase.database.ServerValue.TIMESTAMP });
            if (!lock.committed) return window.showCustomAlert('TIN ĐÃ ĐƯỢC GỬI', 'Bạn chỉ được gửi một tin mở đầu khi chưa kết bạn.', '🔒');
        }
        await window.db.ref(`chat/private/${window.currentPrivateConvo}`).push({ id: window.session.id, name: window.session.name, text, time: firebase.database.ServerValue.TIMESTAMP });
        await window.db.ref(`unread/${targetId}/${window.session.id}`).set(true);
        input.value = '';
        await window.db.ref(`typing/private/${window.currentPrivateConvo}/${window.session.id}`).remove();
        await window.updateStrangerNotice(targetId);
    } catch (error) {
        window.showCustomAlert('KHÔNG GỬI ĐƯỢC', error.message || 'Vui lòng thử lại.', '❌');
    } finally {
        window.__sendingPrivate = false;
        input.readOnly = false;
        if (window.__keepKeyboard) window.__keepKeyboard(input);
    }
};

// Gửi ảnh chat QUA CỔNG MÁY CHỦ (AI + ImgBB + ghi tin nhắn đều ở Worker)
// Client KHÔNG ghi [IMG] trực tiếp vào Firebase → không thể bypass bằng DevTools.
window.uploadChatImage = async () => {
    const input = document.getElementById('chat-img-file');
    const file = input?.files?.[0];
    if (!file || !window.session) return;
    const gw = await window.getImageGatewayUrl();
    if (!gw) {
        return window.showCustomAlert('TẠM CHƯA GỬI ĐƯỢC ẢNH', 'Vui lòng thử lại sau hoặc báo quản trị viên.', '⚠️');
    }
    const user = firebase.auth().currentUser;
    if (!user) return window.showCustomAlert('HẾT PHIÊN ĐĂNG NHẬP', 'Vui lòng đăng nhập lại rồi thử.', '❌');
    const uploadFile = await window.__prepareImageForUpload(file);
    if (!uploadFile) return;
    const channel = window.currentUploadType === 'private' ? 'private' : 'global';
    if (channel === 'private' && (!window.currentPrivateConvo || !window.currentPrivateTarget)) {
        return window.showCustomAlert('LỖI', 'Chưa mở cuộc hội thoại nào.', '⚠️');
    }
    try {
        const idToken = await user.getIdToken();
        const formData = new FormData();
        formData.append('image', uploadFile);
        formData.append('idToken', idToken);
        formData.append('channel', channel);
        if (channel === 'global') formData.append('village', window.currentVillage || 'hs');
        else {
            formData.append('convo', window.currentPrivateConvo);
            formData.append('targetId', window.currentPrivateTarget);
        }
        const res = await fetch(gw + '/chat-image', { method: 'POST', body: formData });
        const out = await res.json().catch(() => ({}));
        if (!res.ok || !out.ok) {
            return window.showCustomAlert('GỬI ẢNH THẤT BẠI', 'Không gửi được ảnh, vui lòng thử lại.', '❌');
        }
        if (channel === 'private' && typeof window.updateStrangerNotice === 'function') {
            window.updateStrangerNotice(window.currentPrivateTarget).catch(() => {});
        }
    } catch (e) {
        window.showCustomAlert('GỬI ẢNH THẤT BẠI', 'Không gửi được ảnh, vui lòng thử lại.', '❌');
    } finally {
        if (input) input.value = '';
    }
};

window.addEventListener('load', () => {
    const waitForSession = setInterval(() => {
        if (!window.session || !window.db) return;
        clearInterval(waitForSession);
        window.loadMyNicknames();
    }, 300);
});

// PRE-FILL: Khi mở trang đăng nhập, nếu có tài khoản đã từng đăng nhập → dùng avatar cache làm logo tạm
(() => {
    const run = () => {
        try {
            const lastId = localStorage.getItem('lastLoginId');
            if (!lastId) return;
            const cachedAvt = localStorage.getItem('cachedAvatar_' + lastId);
            const idInput = document.getElementById('username');
            if (idInput && !idInput.value) idInput.value = lastId;
            const logoEl = document.getElementById('main-login-logo');
            // Chỉ ghi đè nếu chưa có branding logo (tránh đè lên logo lớp học)
            if (logoEl && cachedAvt && !localStorage.getItem('cachedBrandLogo')) {
                logoEl.src = cachedAvt;
                logoEl.classList.remove('hidden');
            }
        } catch(e) {}
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run);
    else run();
})();

// =========================================================
// ADMIN · CHỈNH NỘI QUY LỚP HỌC (LƯU LÊN FIREBASE)
// =========================================================

// --- Chống brute-force PIN quản trị ---
// Lưu số lần sai + thời điểm hết khoá vào localStorage.
// Ngưỡng khoá luỹ tiến: 3 lần sai = 30s, 5 = 2 phút, 7 = 10 phút, 10+ = 1 giờ.
const ADMIN_PIN_LS_KEY = 'adminRulesPinGuard.v1';
function _readPinGuard() {
    try {
        const raw = localStorage.getItem(ADMIN_PIN_LS_KEY);
        if (!raw) return { fails: 0, lockUntil: 0 };
        const obj = JSON.parse(raw);
        return { fails: Number(obj.fails) || 0, lockUntil: Number(obj.lockUntil) || 0 };
    } catch(_) { return { fails: 0, lockUntil: 0 }; }
}
function _writePinGuard(g) {
    try { localStorage.setItem(ADMIN_PIN_LS_KEY, JSON.stringify(g)); } catch(_) {}
}
function _clearPinGuard() {
    try { localStorage.removeItem(ADMIN_PIN_LS_KEY); } catch(_) {}
}
function _lockDurationFor(fails) {
    if (fails >= 10) return 60 * 60 * 1000;
    if (fails >= 7)  return 10 * 60 * 1000;
    if (fails >= 5)  return 2  * 60 * 1000;
    if (fails >= 3)  return 30 * 1000;
    return 0;
}
function _fmtRemain(ms) {
    const s = Math.max(1, Math.ceil(ms / 1000));
    if (s < 60) return s + ' giây';
    const m = Math.floor(s / 60), r = s % 60;
    return r ? (m + ' phút ' + r + ' giây') : (m + ' phút');
}
let _pinLockTimer = null;
function _renderPinLockUI() {
    const gate  = document.getElementById('admin-rules-gate');
    const input = document.getElementById('admin-rules-pin');
    if (!gate) return;
    let hint = document.getElementById('admin-rules-lock-hint');
    if (!hint) {
        hint = document.createElement('p');
        hint.id = 'admin-rules-lock-hint';
        hint.style.cssText = 'margin-top:10px;font-size:12px;text-align:center;font-weight:600;';
        gate.appendChild(hint);
    }
    const btn = gate.querySelector('button.btn-royal');
    const g = _readPinGuard();
    const now = Date.now();
    if (g.lockUntil > now) {
        const remain = g.lockUntil - now;
        hint.style.color = '#dc3545';
        hint.textContent = '🔒 Tạm khoá do nhập sai nhiều lần. Thử lại sau ' + _fmtRemain(remain) + '.';
        if (input) { input.disabled = true; input.value = ''; }
        if (btn)   { btn.disabled = true; btn.style.opacity = '0.5'; btn.style.cursor = 'not-allowed'; }
        if (_pinLockTimer) clearTimeout(_pinLockTimer);
        _pinLockTimer = setTimeout(_renderPinLockUI, Math.min(remain, 1000));
    } else {
        if (_pinLockTimer) { clearTimeout(_pinLockTimer); _pinLockTimer = null; }
        if (input) input.disabled = false;
        if (btn)   { btn.disabled = false; btn.style.opacity = ''; btn.style.cursor = ''; }
        if (g.fails > 0) {
            const left = Math.max(0, 3 - g.fails);
            hint.style.color = '#e67e22';
            hint.textContent = g.fails >= 3
                ? ('⚠️ Đã sai ' + g.fails + ' lần. Sai thêm sẽ bị khoá lâu hơn.')
                : ('⚠️ Đã sai ' + g.fails + ' lần. Còn ' + left + ' lần trước khi tạm khoá.');
        } else {
            hint.textContent = '';
        }
    }
}

window.openAdminRulesGate = function() {
    const modal = document.getElementById('admin-rules-modal');
    const gate  = document.getElementById('admin-rules-gate');
    const edit  = document.getElementById('admin-rules-editor');
    const pin   = document.getElementById('admin-rules-pin');
    if (!modal) return;
    if (gate) gate.classList.remove('hidden');
    if (edit) edit.classList.add('hidden');
    if (pin) { pin.value = ''; setTimeout(() => { if (!pin.disabled) pin.focus(); }, 60); }
    modal.classList.remove('hidden');
    _renderPinLockUI();
};

window.closeAdminRules = function() {
    const modal = document.getElementById('admin-rules-modal');
    if (modal) modal.classList.add('hidden');
    if (_pinLockTimer) { clearTimeout(_pinLockTimer); _pinLockTimer = null; }
};

window.verifyAdminRulesPin = async function() {
    const pinInput = document.getElementById('admin-rules-pin');
    if (!pinInput) return;

    const guard = _readPinGuard();
    const now = Date.now();
    if (guard.lockUntil > now) {
        _renderPinLockUI();
        return window.showCustomAlert && window.showCustomAlert(
            'ĐANG TẠM KHOÁ',
            'Bạn đã nhập sai PIN nhiều lần. Vui lòng thử lại sau ' + _fmtRemain(guard.lockUntil - now) + '.',
            '🔒'
        );
    }

    const pin = (pinInput.value || '').trim();
    if (!pin) {
        return window.showCustomAlert && window.showCustomAlert('THIẾU PIN', 'Vui lòng nhập PIN quản trị', '🔑');
    }
    if (!window.db) {
        return window.showCustomAlert && window.showCustomAlert('CHƯA KẾT NỐI', 'Firebase chưa sẵn sàng, thử lại sau vài giây', '⚠️');
    }
    try {
        const truePin = await window.getAdminPin();
        if (!truePin) {
            return window.showCustomAlert && window.showCustomAlert('CHƯA CÀI PIN', 'PIN quản trị chưa được thiết lập trên Firebase (secrets/clearPin)', '⚠️');
        }
        if (String(pin) !== String(truePin)) {
            const g = _readPinGuard();
            g.fails = (g.fails || 0) + 1;
            const lockMs = _lockDurationFor(g.fails);
            if (lockMs > 0) g.lockUntil = Date.now() + lockMs;
            _writePinGuard(g);
            pinInput.value = '';
            _renderPinLockUI();
            const msg = lockMs > 0
                ? ('Sai PIN. Tạm khoá ' + _fmtRemain(lockMs) + ' để bảo vệ tài khoản.')
                : ('PIN quản trị không đúng. Đã sai ' + g.fails + ' lần.');
            return window.showCustomAlert && window.showCustomAlert(lockMs > 0 ? 'TẠM KHOÁ' : 'SAI PIN', msg, lockMs > 0 ? '🔒' : '🚫');
        }
        _clearPinGuard();
        _renderPinLockUI();
        const gate = document.getElementById('admin-rules-gate');
        const edit = document.getElementById('admin-rules-editor');
        const ta   = document.getElementById('admin-rules-textarea');
        if (gate) gate.classList.add('hidden');
        if (edit) edit.classList.remove('hidden');
        const rulesSnap = await window.db.ref('config/classRules').once('value');
        const cur = rulesSnap && rulesSnap.val();
        if (ta) {
            if (cur && typeof cur === 'string') {
                ta.value = cur;
            } else {
                ta.value = 'Đi học đúng giờ, đầy đủ đồng phục.\nTôn trọng thầy cô và bạn bè.\nGiữ trật tự trong giờ học.\nTham gia đầy đủ các buổi sinh hoạt lớp.';
            }
            setTimeout(() => ta.focus(), 80);
        }
    } catch (err) {
        window.showCustomAlert && window.showCustomAlert('LỖI', 'Không kiểm tra được PIN: ' + err.message, '❌');
    }
};

window.saveAdminRules = async function() {
    const ta = document.getElementById('admin-rules-textarea');
    const status = document.getElementById('admin-rules-status');
    if (!ta) return;
    const text = (ta.value || '').trim();
    if (!text) {
        if (status) status.textContent = '⚠️ Nội quy trống — hãy nhập ít nhất 1 dòng';
        return;
    }
    if (!window.db) {
        if (status) status.textContent = '⚠️ Firebase chưa sẵn sàng';
        return;
    }
    if (status) status.textContent = '⏳ Đang lưu lên Firebase…';
    try {
        await window.db.ref('config/classRules').set(text);
        await window.db.ref('config/classRulesUpdatedAt').set(Date.now());
        if (status) status.textContent = '✅ Đã lưu — nội quy đã đồng bộ tới toàn bộ học viên';
        setTimeout(() => window.closeAdminRules(), 900);
    } catch (err) {
        if (status) status.textContent = '❌ Lỗi lưu: ' + err.message;
    }
};


// =========================================================
// TRUNG TÂM MÃ PIN (chỉ Admin) — Boss quản lý toàn bộ PIN & mật khẩu
// - PIN Admin hệ thống (config/clearPin)

// - Lịch sử đóng tiền (payment_history/*)
// - Kho mật khẩu (user_passwords/admin)
// =========================================================
window.pinCenterState = {
    pins: {},
    history: {},
    filter: 'active',
    refs: { pins: null, history: null, config: null, pass: null }
};

window.loadPinCenter = () => {
    if (!window.session || !window.isBoss()) {
        ['pinc-pin-card', 'pinc-vault-card'].forEach(id => { const el = document.getElementById(id); if (el) el.classList.add('hidden'); });
        return window.showCustomAlert('KHÔNG CÓ QUYỀN', 'Chỉ Boss mới được vào Trung tâm Mã PIN.', '🔒');
    }
    ['pinc-pin-card', 'pinc-vault-card'].forEach(id => { const el = document.getElementById(id); if (el) el.classList.remove('hidden'); });
    const S = window.pinCenterState;

    // Detach cũ
    ['config', 'pass'].forEach(k => {
        if (S.refs[k]) { try { S.refs[k].off(); } catch(e){} S.refs[k] = null; }
    });

    // 1. PIN Admin master (ưu tiên nhánh bảo mật secrets/, tự chuyển từ config/ nếu còn bản cũ)
    S.refs.config = window.db.ref('secrets/clearPin');
    S.refs.config.on('value', async snap => {
        let v = snap.val();
        if (!v && window.getAdminPin) v = await window.getAdminPin();
        window.pinCenterState.__adminPin = v ? String(v) : '';
        window.renderPinAdminView();
        window.renderAdminVault();
    }, err => {
        // Rules chặn secrets/ -> vẫn nạp bằng đường dự phòng (config)
        console.warn('[pincenter] secrets bị chặn:', err.message);
        if (window.getAdminPin) window.getAdminPin().then(v => {
            window.pinCenterState.__adminPin = v ? String(v) : '';
            window.renderPinAdminView();
            window.renderAdminVault();
        }).catch(() => {});
    });

    // 2. PIN đóng tiền
    S.refs.pass = window.db.ref('user_passwords/admin');
    S.refs.pass.on('value', snap => {
        window.pinCenterState.__adminPass = (snap.val() && snap.val().pass) || '';
        window.renderAdminVault();
    });
};

window.unloadPinCenter = () => {
    const S = window.pinCenterState;
    ['config', 'pass'].forEach(k => {
        if (S.refs[k]) { try { S.refs[k].off(); } catch(e){} S.refs[k] = null; }
    });
    // BẢO MẬT: rời tab là ẩn hết PIN/mật khẩu đang hiện
    window.__pinAdminRevealed = false;
    window.__adminPassRevealed = false;
};

// --- Card 1: PIN Admin ---
window.__pinAdminRevealed = false;
window.togglePinAdminReveal = () => {
    window.__pinAdminRevealed = !window.__pinAdminRevealed;
    window.renderPinAdminView();
};
window.renderPinAdminView = () => {
    const val = document.getElementById('pinc-admin-pin-value');
    const btn = document.getElementById('pinc-admin-pin-eye');
    if (!val) return;
    const pin = window.pinCenterState.__adminPin || '';
    const shown = !!window.__pinAdminRevealed;
    // Mask cố định 8 chấm để không lộ độ dài PIN
    val.textContent = shown ? (pin || '(chưa đặt)') : '••••••••';
    val.classList.toggle('is-revealed', shown);
    if (btn) {
        btn.textContent = shown ? 'ẨN' : 'HIỆN';
        btn.classList.toggle('is-on', shown);
        btn.setAttribute('aria-pressed', shown ? 'true' : 'false');
    }
};

// --- Card 4: Kho mật khẩu ---
window.__adminPassRevealed = false;
window.toggleAdminPassReveal = () => {
    window.__adminPassRevealed = !window.__adminPassRevealed;
    window.renderAdminVault();
};
window.renderAdminVault = () => {
    const wrap = document.getElementById('pinc-vault-list');
    if (!wrap) return;
    const pass = window.pinCenterState.__adminPass || '';
    const MASK = '••••••••';
    const revealed = !!window.__adminPassRevealed;
    wrap.innerHTML = `
      <div class="sec-credential">
        <div class="sec-credential-value sec-secret-pink">${revealed ? (window.escapeHTML(pass) || '(chưa lưu)') : MASK}</div>
        <div class="sec-credential-actions">
          <button type="button" class="sec-mini-btn ${revealed ? 'is-on' : ''}" onclick="window.toggleAdminPassReveal()" aria-pressed="${revealed ? 'true' : 'false'}">${revealed ? 'ẨN' : 'HIỆN'}</button>
          <button type="button" class="sec-mini-btn sec-mini-ghost" onclick="window.dmCopySecret('pass')">COPY</button>
        </div>
      </div>`;
};

// Copy PIN/mật khẩu admin - chỉ copy khi đã bấm HIỆN
window.dmCopySecret = (which) => {
    const S = window.pinCenterState || {};
    if (which === 'pin') {
        if (!window.__pinAdminRevealed) return window.showCustomAlert('ĐANG ẨN', 'Bấm HIỆN trước khi sao chép PIN.', '👀');
        if (!S.__adminPin) return window.showCustomAlert('TRỐNG', 'Chưa có PIN để sao chép.', '⚠️');
        return window.safeCopyText(S.__adminPin, '✅ Đã copy PIN ADMIN');
    }
    if (!window.__adminPassRevealed) return window.showCustomAlert('ĐANG ẨN', 'Bấm HIỆN trước khi sao chép mật khẩu.', '👀');
    if (!S.__adminPass) return window.showCustomAlert('TRỐNG', 'Chưa có mật khẩu để sao chép.', '⚠️');
    return window.safeCopyText(S.__adminPass, '✅ Đã copy MẬT KHẨU ADMIN');
};

// Hook switchTab để load/unload PIN Center
(() => {
    const prev = window.switchTab;
    window.switchTab = (id) => {
        if (typeof prev === 'function') prev(id);
        if (id === 'pincenter') {
            window.loadPinCenter();
        } else if (window.pinCenterState && window.pinCenterState.refs && window.pinCenterState.refs.config) {
            window.unloadPinCenter();
        }
    };
})();



// ==========================================
// BẢN VÁ v2: CÔNG TẮC MÀU PHỤNG VỤ
//  - Admin/Quản lý chỉnh -> ghi lên Firebase -> MỌI tài khoản đổi theo tức thì
//  - Học sinh / Giáo viên: chỉ xem, không tự đổi (tránh lệch màu giữa các máy)
//  - Không bao giờ tự reset về Hồng khi node Firebase còn trống
//  - Tự gắn lại listener khi Firebase khởi tạo lại (đăng nhập/đăng xuất)
// ==========================================
(() => {
  const PALETTE = {
    pink:   { name: 'Hồng (mặc định)', main: '#ff4d94', soft: '#ffeef2', softDark: '#2a1620' },
    white:  { name: 'Trắng / Vàng',    main: '#c9a227', soft: '#fdf6e3', softDark: '#2a2416' },
    green:  { name: 'Xanh lá',         main: '#2e7d5b', soft: '#e8f5ef', softDark: '#132a22' },
    violet: { name: 'Tím',             main: '#6a3b8a', soft: '#f2ebf7', softDark: '#221630' },
    red:    { name: 'Đỏ',              main: '#c62828', soft: '#fdeaea', softDark: '#2c1414' },
    rose:   { name: 'Hồng phụng vụ',   main: '#e77aa8', soft: '#fdeef4', softDark: '#2a1a22' }
  };
  const VALID = Object.keys(PALETTE);
  const norm = (k) => (VALID.indexOf(k) !== -1 ? k : 'pink');

  // --- Tính ngày Phục Sinh (thuật toán Meeus/Jones/Butcher) ---
  const easterOf = (y) => {
    const a=y%19,b=Math.floor(y/100),c=y%100,d=Math.floor(b/4),e=b%4,
      f=Math.floor((b+8)/25),g=Math.floor((b-f+1)/3),h=(19*a+b-d-g+15)%30,
      i=Math.floor(c/4),k=c%4,l=(32+2*e+2*i-h-k)%7,m=Math.floor((a+11*h+22*l)/451),
      mo=Math.floor((h+l-7*m+114)/31),da=((h+l-7*m+114)%31)+1;
    return new Date(Date.UTC(y,mo-1,da));
  };
  const dayDiff = (a,b) => Math.round((a-b)/86400000);

  window.autoLiturgyColor = (date) => {
    const now = date ? new Date(date) : new Date(typeof window.now === 'function' ? window.now() : Date.now());
    const d = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
    const y = d.getUTCFullYear();
    const easter = easterOf(y);
    const ashWed = new Date(easter); ashWed.setUTCDate(easter.getUTCDate() - 46);
    const pentecost = new Date(easter); pentecost.setUTCDate(easter.getUTCDate() + 49);
    const palm = new Date(easter); palm.setUTCDate(easter.getUTCDate() - 7);
    const laetare = new Date(easter); laetare.setUTCDate(easter.getUTCDate() - 21);
    const xmas = new Date(Date.UTC(y, 11, 25));
    const advent = new Date(xmas); advent.setUTCDate(xmas.getUTCDate() - (xmas.getUTCDay() === 0 ? 28 : 21 + xmas.getUTCDay()));
    const gaudete = new Date(advent); gaudete.setUTCDate(advent.getUTCDate() + 14);

    const same = (a,b) => dayDiff(a,b) === 0;
    if (same(d, gaudete) || same(d, laetare)) return 'rose';
    if (same(d, pentecost) || same(d, palm) || (dayDiff(d, easter) >= -2 && dayDiff(d, easter) <= -1)) return 'red';
    if (d >= ashWed && d < easter) return 'violet';
    if (d >= easter && d <= pentecost) return 'white';
    if (d >= advent && d <= new Date(Date.UTC(y, 11, 24))) return 'violet';
    if (d >= xmas || d <= new Date(Date.UTC(y, 0, 12))) return 'white';
    return 'green';
  };

  const canEdit = () => {
    try {
      return typeof window.isAdminLevel === 'function' && window.isAdminLevel() === true && window.isDemoMode !== true;
    } catch (e) { return false; }
  };

  // --- Áp màu lên toàn bộ giao diện (kể cả màn hình bảo trì) ---
  window.applyLiturgyColor = (key) => {
    key = norm(key);
    const p = PALETTE[key];
    const root = document.documentElement;
    const isDark = root.getAttribute('data-theme') === 'dark';
    root.style.setProperty('--pink', p.main);
    root.style.setProperty('--soft', isDark ? p.softDark : p.soft);
    root.setAttribute('data-liturgy', key);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', p.main);
    window.currentLiturgy = key;
    document.querySelectorAll('.lit-swatch').forEach(b =>
      b.classList.toggle('active', b.dataset.liturgy === key));
    const lbl = document.getElementById('liturgy-current-lbl');
    if (lbl) {
      lbl.innerText = (window.liturgyAuto ? '🔄 Tự động: ' : '🎨 Thủ công: ') + p.name +
        (canEdit() ? '' : ' — do Ban Quản Trị cài đặt');
    }
  };

  window.refreshLiturgy = () => {
    window.liturgyManual = norm(window.liturgyManual);
    const key = window.liturgyAuto ? window.autoLiturgyColor() : window.liturgyManual;
    window.applyLiturgyColor(key);
    const editable = canEdit();
    const zone = document.getElementById('liturgy-manual-zone');
    if (zone) zone.style.opacity = (window.liturgyAuto || !editable) ? '0.45' : '1';
    document.querySelectorAll('.lit-swatch').forEach(b => { b.disabled = !!window.liturgyAuto || !editable; });
    const auto = document.getElementById('liturgy-auto-toggle');
    if (auto) { auto.checked = !!window.liturgyAuto; auto.disabled = !editable; }
  };

  // --- Khôi phục từ cache ngay lập tức (chạy cả khi chưa có Firebase / đang bảo trì) ---
  try {
    window.liturgyAuto = localStorage.getItem('liturgyAuto') === 'true';
    window.liturgyManual = norm(localStorage.getItem('liturgyManual'));
  } catch (e) { window.liturgyAuto = false; window.liturgyManual = 'pink'; }
  window.refreshLiturgy();

  const cacheLocal = () => {
    try {
      localStorage.setItem('liturgyAuto', String(!!window.liturgyAuto));
      localStorage.setItem('liturgyManual', norm(window.liturgyManual));
    } catch (e) {}
  };

  // --- Lưu + đồng bộ lên Firebase (chỉ quản trị). Có hàng đợi nếu Firebase chưa sẵn sàng ---
  let pendingWrite = null;
  const flushWrite = () => {
    if (!pendingWrite || !window.db || !canEdit()) return;
    const payload = pendingWrite;
    pendingWrite = null;
    window.db.ref('config/liturgy').set(payload)
      .then(() => {
        if (typeof window.showToast === 'function') {
          try { window.showToast('Đã đồng bộ màu phụng vụ cho toàn bộ tài khoản ✓', true); } catch (e) {}
        }
      })
      .catch(err => {
        console.warn('[Liturgy] sync fail', err);
        pendingWrite = payload; // thử lại ở nhịp sau
        if (typeof window.showToast === 'function') {
          try { window.showToast('Chưa đồng bộ được màu — sẽ tự thử lại', false); } catch (e) {}
        }
      });
  };

  const persist = () => {
    cacheLocal();
    if (!canEdit()) return;
    pendingWrite = {
      auto: !!window.liturgyAuto,
      color: norm(window.liturgyManual),
      updatedAt: typeof window.now === 'function' ? window.now() : Date.now(),
      updatedBy: (window.session && (window.session.name || window.session.uid)) || 'admin'
    };
    flushWrite();
  };
  setInterval(flushWrite, 3000); // tự thử lại khi mạng/Firebase trở lại

  // --- Sự kiện công tắc & ô màu (uỷ quyền nên không sợ DOM tạo sau) ---
  document.addEventListener('change', (ev) => {
    if (ev.target && ev.target.id === 'liturgy-auto-toggle') {
      if (!canEdit()) { ev.target.checked = !!window.liturgyAuto; return; }
      window.liturgyAuto = ev.target.checked;
      window.refreshLiturgy();
      persist();
    }
    if (ev.target && ev.target.id === 'dark-mode-toggle') {
      setTimeout(() => window.applyLiturgyColor(window.currentLiturgy || 'pink'), 0);
    }
  });
  document.addEventListener('click', (ev) => {
    const sw = ev.target && ev.target.closest ? ev.target.closest('.lit-swatch') : null;
    if (!sw || window.liturgyAuto || !canEdit()) return;
    window.liturgyManual = norm(sw.dataset.liturgy);
    window.refreshLiturgy();
    persist();
  });

  // --- Lắng nghe đồng bộ thời gian thực từ Firebase (tự gắn lại nếu db đổi) ---
  let boundDb = null;
  const attach = () => {
    if (!window.db || window.db === boundDb) return;
    boundDb = window.db;
    const ref = window.db.ref('config/liturgy');
    ref.on('value', s => {
      const v = s.val();
      if (!v || typeof v !== 'object') {
        // Node còn trống: GIỮ NGUYÊN màu hiện tại, admin sẽ tạo dữ liệu gốc
        if (canEdit()) persist();
        return;
      }
      window.liturgyAuto = v.auto === true;
      window.liturgyManual = norm(v.color);
      cacheLocal();
      window.refreshLiturgy();
    }, err => {
      console.warn('[Liturgy] listen fail', err);
      boundDb = null; // cho phép gắn lại
    });
  };
  attach();
  setInterval(attach, 1000);

  // --- Tự cập nhật khi sang ngày mới (chế độ tự động) ---
  setInterval(() => { if (window.liturgyAuto) window.refreshLiturgy(); }, 10 * 60 * 1000);

  // --- Mở tab Cài đặt thì đồng bộ lại trạng thái công tắc ---
  const prevSwitchTab = window.switchTab;
  window.switchTab = (id) => {
    if (typeof prevSwitchTab === 'function') prevSwitchTab(id);
    if (id === 'settings') setTimeout(() => window.refreshLiturgy(), 0);
  };
})();

// ==========================================
// BẢN VÁ: THIẾU HÀM commitPayment (gây lỗi "window.commitPayment is not a function")
// ==========================================
window.commitPayment = (studentId, nextPaid, wasPaid, opts = {}) => {
    if (!window.requireRole(['admin', 'ql', 'gv'], 'cập nhật đóng tiền')) return Promise.resolve(false);
    if (!window.db || !studentId) return Promise.resolve(false);

    const s = (window.paymentState.students || []).find(x => x.id === studentId);
    const now = typeof window.now === 'function' ? window.now() : Date.now();
    const actor = (window.session && (window.session.name || window.session.uid)) || 'system';
    const record = {
        status: nextPaid ? 'paid' : 'unpaid',
        paidAt: nextPaid ? now : null,
        paidDate: nextPaid ? (typeof window.getDateStr === 'function' ? window.getDateStr() : new Date(now).toISOString().slice(0, 10)) : null,
        updatedAt: now,
        updatedBy: (window.session && window.session.uid) || 'system',
        updatedByName: actor
    };

    // Cập nhật lạc quan: giao diện đổi ngay lập tức, chỉ vá đúng 1 dòng
    const prev = window.paymentState.payments[studentId];
    window.paymentState.payments[studentId] = record;
    window.paymentState.pending[studentId] = true;
    window.syncPaymentRow(studentId);

    const writes = { [`payments/${studentId}`]: record };
    const histKey = window.db.ref('payment_history').push().key;
    writes[`payment_history/${histKey}`] = {
        studentId, studentName: (s && s.name) || studentId,
        from: wasPaid ? 'paid' : 'unpaid', to: record.status,
        at: now, byName: actor
    };

    return window.db.ref().update(writes).then(() => {
        delete window.paymentState.pending[studentId];
        window.syncPaymentRowQuiet(studentId);
        window.showPayToast(
            `${(s && s.name) || studentId}: ${nextPaid ? 'đã đóng tiền ✓' : 'chưa đóng tiền'}`,
            true
        );
        return true;
    }).catch(err => {
        // Khôi phục nếu ghi thất bại
        delete window.paymentState.pending[studentId];
        if (prev === undefined) delete window.paymentState.payments[studentId];
        else window.paymentState.payments[studentId] = prev;
        window.syncPaymentRow(studentId);
        console.error('[commitPayment]', err);
        window.showPayToast('Không lưu được — kiểm tra kết nối', false);
        if (typeof window.showCustomAlert === 'function') {
            window.showCustomAlert('❌ LỖI', 'Không lưu được trạng thái đóng tiền: ' + (err && err.message ? err.message : err));
        }
        return false;
    });
};

/* =========================================================================
   PHẦN GỘP: NỘI DUNG CỦA patch.js (bản mới) — nạp sau nên ghi đè bản cũ
   Đã tách CSS sang style.css, không còn chèn <style> động.
   ========================================================================= */
/* =========================================================================
   PATCH.JS — XÂY LẠI TAB TÀI KHOẢN + TAB THÔNG BÁO (PHÂN LUỒNG VAI TRÒ)
   Nạp SAU script.js nên mọi hàm ở đây sẽ ghi đè bản cũ.
   ========================================================================= */
(function () {
  "use strict";

  const esc = (s) => (window.escapeHTML ? window.escapeHTML(String(s == null ? "" : s)) : String(s == null ? "" : s));
  const now = () => (typeof window.now === "function" ? window.now() : Date.now());
  const toast = (m, ok = true) => (typeof window.showToast === "function" ? window.showToast(m, ok) : console.log(m));
  const alertBox = (t, m, i) => (typeof window.showCustomAlert === "function" ? window.showCustomAlert(t, m, i) : alert(t + "\n" + m));
  const confirmBox = (t, m, cb) => (typeof window.showCustomConfirm === "function" ? window.showCustomConfirm(t, m, cb) : (confirm(t + "\n" + m) && cb()));
  const role = () => (window.session && window.session.role) || "hs";
  const isAdmin = () => role() === "admin" || window.isDemoMode === true;
  const isQl = () => role() === "ql";
  const isGv = () => role() === "gv";
  const fmtTime = (ms) => {
    if (!ms) return "--:--";
    const d = new Date(ms);
    const p = (n) => (n < 10 ? "0" + n : n);
    return `${p(d.getHours())}:${p(d.getMinutes())} ${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()}`;
  };
  const ROLE_TEXT = { admin: "QUẢN LÝ (BOSS)", ql: "QUẢN LÝ", gv: "GIÁO VIÊN", hs: "HỌC SINH", cuu_hs: "CỰU HỌC SINH" };
  const ROLE_COLOR = { admin: "#673AB7", ql: "#9C27B0", gv: "#1877F2", hs: "#4CAF50", cuu_hs: "#607D8B" };


  /* ------------------------------------------------------- MODAL ĐỘNG */
  function ensureModals() {
    if (document.getElementById("acc-sheet-modal")) return;
    const wrap = document.createElement("div");
    wrap.innerHTML = `
    <div id="acc-sheet-modal" class="hidden overlay-dark flex-center" style="z-index:100001;">
      <div class="modal-box shadow-lux fade-in" style="border-top:6px solid var(--pink);padding:24px 18px;border-radius:22px;position:relative;max-width:380px;width:92%;">
        <button onclick="window.toggleModal('acc-sheet-modal',false)" style="position:absolute;top:12px;right:14px;background:none;border:none;font-size:20px;color:var(--text-light);cursor:pointer;">&#10005;</button>
        <div id="acc-sheet-head" style="margin-bottom:18px;"></div>
        <div id="acc-sheet-actions" style="display:flex;flex-direction:column;gap:10px;"></div>
      </div>
    </div>
    <div id="acc-edit-modal" class="hidden overlay-dark flex-center" style="z-index:100002;">
      <div class="modal-box shadow-lux fade-in" style="border-top:6px solid #1877F2;padding:24px 18px;border-radius:22px;position:relative;max-width:380px;width:92%;">
        <button onclick="window.toggleModal('acc-edit-modal',false)" style="position:absolute;top:12px;right:14px;background:none;border:none;font-size:20px;color:var(--text-light);cursor:pointer;">&#10005;</button>
        <h3 style="color:#1877F2;font-weight:900;margin-bottom:14px;">SỬA THÔNG TIN</h3>
        <input type="hidden" id="acc-edit-uid">
        <input type="text" id="acc-edit-name" placeholder="Tên hiển thị" style="width:100%;padding:12px;border-radius:12px;border:1px solid var(--border);background:var(--bg);color:var(--text);margin-bottom:10px;">
        <select id="acc-edit-role" style="width:100%;padding:12px;border-radius:12px;border:1px solid var(--border);background:var(--bg);color:var(--text);margin-bottom:14px;"></select>
        <button class="acc-sheet-btn" style="background:#1877F2;" onclick="window.saveAccountEdit()">LƯU THAY ĐỔI</button>
      </div>
    </div>
    <div id="acc-pass-modal" class="hidden overlay-dark flex-center" style="z-index:100002;">
      <div class="modal-box shadow-lux fade-in" style="border-top:6px solid #9C27B0;padding:24px 18px;border-radius:22px;position:relative;max-width:380px;width:92%;">
        <button onclick="window.toggleModal('acc-pass-modal',false)" style="position:absolute;top:12px;right:14px;background:none;border:none;font-size:20px;color:var(--text-light);cursor:pointer;">&#10005;</button>
        <h3 style="color:#9C27B0;font-weight:900;margin-bottom:6px;">ĐỔI MẬT KHẨU</h3>
        <p id="acc-pass-name" style="font-size:13px;color:var(--text-light);font-weight:bold;margin-bottom:14px;"></p>
        <input type="hidden" id="acc-pass-uid">
        <input type="hidden" id="acc-pass-old">
        <input type="text" id="acc-pass-new" placeholder="Mật khẩu mới (tối thiểu 6 ký tự)" style="width:100%;padding:12px;border-radius:12px;border:1px solid var(--border);background:var(--bg);color:var(--text);margin-bottom:14px;">
        <button class="acc-sheet-btn" style="background:#9C27B0;" onclick="window.saveAccountPassword()">ĐỔI MẬT KHẨU</button>
      </div>
    </div>`;
    document.body.appendChild(wrap);
  }

  /* =====================================================================
     PHÂN QUYỀN TÀI KHOẢN
     - admin : toàn quyền, là người DUY NHẤT được XOÁ tài khoản
     - ql    : tạo / sửa / khoá mọi tài khoản TRỪ admin, không được xoá
     - gv    : chỉ được KHOÁ / MỞ KHOÁ học sinh, tạo tài khoản học sinh
     - hs    : không thấy tab này
     ===================================================================== */
  const canSeeAccountTab = () => isAdmin() || isQl() || isGv();
  const canCreate = () => isAdmin() || isQl() || isGv();
  const creatableRoles = () => (isAdmin() ? ["hs", "cuu_hs", "gv", "ql"] : isQl() ? ["hs", "cuu_hs", "gv", "ql"] : ["hs"]);
  const canTouch = (targetRole, targetId) => {
    if (targetId === (window.session && window.session.id)) return false;
    if (targetRole === "admin" || targetId === "admin") return isAdmin();
    if (isAdmin() || isQl()) return true;
    if (isGv()) return targetRole === "hs" || targetRole === "cuu_hs";
    return false;
  };
  const canEditInfo = (tr, ti) => canTouch(tr, ti) && (isAdmin() || isQl());
  const canLock = (tr, ti) => canTouch(tr, ti);
  const canDelete = (tr, ti) => isAdmin() && ti !== "admin" && tr !== "admin";
  const canSeeLockLog = () => isAdmin() || isQl();

  /* --------------------------------------------------------- TAB TÀI KHOẢN */
  window.__accFilter = "all";
  window.__accSearch = "";

  window.setAccountFilter = (f) => {
    window.__accFilter = f;
    document.querySelectorAll("#acc-filter-bar .acc-chip").forEach((c) => c.classList.toggle("active", c.dataset.filter === f));
    renderAccounts();
  };
  window.searchStudent = () => {
    const el = document.getElementById("search-user");
    window.__accSearch = el ? el.value.trim().toLowerCase() : "";
    renderAccounts();
  };

  function fillCreateRoleSelect() {
    const sel = document.getElementById("new-role");
    if (!sel) return;
    sel.innerHTML = creatableRoles().map((r) => `<option value="${r}">${ROLE_TEXT[r]}</option>`).join("");
    const card = document.getElementById("acc-create-card");
    if (card) card.classList.toggle("hidden", !canCreate());
  }

  /* TỰ CHỮA GIAO DIỆN: nếu HTML trên host là bản CŨ (chưa có acc-list-staff/
     acc-list-student, vì trước đây dùng bảng list-gv/list-hs), thì dựng lại
     khung danh sách ngay trong #tab-users để tab Tài khoản không bị trắng. */
  function ensureAccountTabShell() {
    if (document.getElementById("acc-list-staff") && document.getElementById("acc-list-student")) return true;
    const tab = document.getElementById("tab-users") || document.getElementById("tab-manage");
    if (!tab) return false;
    const box = document.createElement("div");
    box.id = "acc-selfheal-wrap";
    box.innerHTML = `
      <div id="acc-filter-bar" style="display:flex;gap:6px;flex-wrap:wrap;margin:10px 0 15px;">
        <span class="acc-chip active" data-filter="all" onclick="window.setAccountFilter('all')">Tất cả</span>
        <span class="acc-chip" data-filter="gv" onclick="window.setAccountFilter('gv')">Giáo viên</span>
        <span class="acc-chip" data-filter="ql" onclick="window.setAccountFilter('ql')">Quản lý</span>
        <span class="acc-chip" data-filter="hs" onclick="window.setAccountFilter('hs')">Học sinh</span>
        <span class="acc-chip" data-filter="cuu_hs" onclick="window.setAccountFilter('cuu_hs')">Cựu HS</span>
        <span class="acc-chip" data-filter="locked" onclick="window.setAccountFilter('locked')">Đang khoá</span>
      </div>
      <div class="card shadow-lux mb-15">
        <h4 style="color:var(--pink);margin-bottom:10px;">GIÁO VIÊN / QUẢN LÝ</h4>
        <div id="acc-list-staff" style="display:flex;flex-direction:column;gap:10px;"></div>
      </div>
      <div class="card shadow-lux mb-15">
        <h4 style="color:var(--pink);margin-bottom:10px;">HỌC SINH</h4>
        <div id="acc-list-student" style="display:flex;flex-direction:column;gap:10px;"></div>
      </div>`;
    tab.appendChild(box);
    return true;
  }

  function renderAccounts() {
    ensureAccountTabShell();
    const staffEl = document.getElementById("acc-list-staff");
    const hsEl = document.getElementById("acc-list-student");
    if (!staffEl || !hsEl) return;

    const users = window.__accUsers || {};
    const pass = window.__accPass || {};
    let staff = "", hs = "", total = 0, nStaff = 0, nHs = 0, nLocked = 0;

    Object.keys(users).sort().forEach((uid) => {
      const u = users[uid] || {};
      const r = u.role || "hs";
      if (!isAdmin() && (uid === "admin" || r === "admin")) return;
      total++;
      if (r === "gv" || r === "ql" || r === "admin") nStaff++; else nHs++;
      if (u.isLocked) nLocked++;

      const f = window.__accFilter;
      if (f === "locked" && !u.isLocked) return;
      // Gom vai trò về đúng nhóm nút lọc để khớp dữ liệu thật của tài khoản
      const bucket = r === "gv" ? "gv" : (r === "ql" || r === "admin") ? "ql" : (r === "cuu_hs" ? "cuu_hs" : "hs");
      if (f !== "all" && f !== "locked" && bucket !== f) return;
      const q = window.__accSearch;
      if (q && !(uid.toLowerCase().includes(q) || String(u.name || "").toLowerCase().includes(q))) return;

      const showPass = isAdmin() || isQl() || (isGv() && r === "hs");
      const pv = showPass && pass[uid] && pass[uid].pass ? pass[uid].pass : "••••••";
      const avt = u.avatar || "https://cdn-icons-png.flaticon.com/512/149/149071.png";
      const lockBadge = u.isLocked ? `<span class="acc-badge" style="background:#FF9800;">🔒 ĐÃ KHOÁ</span>` : "";
      const row = `
      <div class="acc-row">
        <img src="${window.escapeHTML(avt)}" alt="">
        <div class="acc-main">
          <div style="font-weight:900;color:var(--pink);font-size:14px;">${esc(u.name || uid)}
            <span class="acc-badge" style="background:${ROLE_COLOR[r] || "#607D8B"};">${ROLE_TEXT[r] || r}</span>${lockBadge}</div>
          <div style="font-size:11px;color:var(--text-light);font-weight:bold;margin-top:3px;">ID: ${esc(uid.toUpperCase())} • MK: ${esc(pv)}</div>
          ${u.isLocked && u.lockReason ? `<div style="font-size:11px;color:#FF9800;margin-top:3px;">Lý do: ${esc(u.lockReason)}</div>` : ""}
        </div>
        <button class="acc-act" onclick="window.openUserActionMenu('${window.jsStr(uid)}')"><i class="fas fa-ellipsis-v"></i></button>
      </div>`;
      if (r === "gv" || r === "ql" || r === "admin") staff += row; else hs += row;
    });

    staffEl.innerHTML = staff || `<div class="acc-empty">Không có tài khoản phù hợp.</div>`;
    hsEl.innerHTML = hs || `<div class="acc-empty">Không có tài khoản phù hợp.</div>`;
    const set = (id, v) => { const e = document.getElementById(id); if (e) e.innerText = v; };
    set("acc-stat-total", total); set("acc-stat-staff", nStaff); set("acc-stat-hs", nHs); set("acc-stat-locked", nLocked);
  }

  window.loadUsers = () => {
    // DB chưa sẵn sàng (Firebase còn đang khởi tạo / mất mạng): thử lại thay vì
    // im lặng bỏ qua — đây là lý do tab Tài khoản trắng trơn khi vào app nhanh.
    if (!window.db) {
      if (window.__loadUsersRetry) clearTimeout(window.__loadUsersRetry);
      window.__loadUsersTries = (window.__loadUsersTries || 0) + 1;
      if (window.__loadUsersTries <= 60) {
        window.__loadUsersRetry = setTimeout(() => window.loadUsers(), 400);
      }
      return;
    }
    window.__loadUsersTries = 0;
    ensureModals();
    ensureAccountTabShell();
    fillCreateRoleSelect();
    document.querySelectorAll("#acc-filter-bar .acc-chip").forEach((c) => c.classList.toggle("active", c.dataset.filter === window.__accFilter));

    if (window._usersRef) { try { window._usersRef.off(); } catch (e) {} }
    if (window._userPassRef) { try { window._userPassRef.off(); } catch (e) {} }

    window._usersRef = window.db.ref("users");
    window._usersRef.on("value", (s) => {
      const raw = s.val() || {};
      window.allUsersMapFull = raw;
      const visible = {};
      Object.keys(raw).forEach((uid) => {
        if (!(isAdmin() || (window.session && (window.session.role === "gv" || window.session.role === "ql"))) && (uid === "admin" || (raw[uid] && raw[uid].role === "admin"))) return;
        visible[uid] = raw[uid];
      });
      window.allUsersMap = visible;
      window.__accUsers = visible;
      renderAccounts();
    }, (err) => {
      // Firebase chặn đọc (Rules / chưa đăng nhập) — báo rõ thay vì để trắng tab
      console.error("[Accounts] không đọc được /users:", err);
      const staffEl = document.getElementById("acc-list-staff");
      const hsEl = document.getElementById("acc-list-student");
      const msg = `<div class="acc-empty">⚠️ Không tải được dữ liệu từ Firebase (${esc(err && err.message ? err.message : "permission denied")}). Kiểm tra Rules mục /users.</div>`;
      if (staffEl) staffEl.innerHTML = msg;
      if (hsEl) hsEl.innerHTML = msg;
    });

    if (isAdmin() || isQl() || isGv()) {
      window._userPassRef = window.db.ref("user_passwords");
      window._userPassRef.on("value", (p) => { window.__accPass = p.val() || {}; renderAccounts(); },
        (err) => { console.warn("[Accounts] không đọc được /user_passwords:", err); window.__accPass = {}; renderAccounts(); });
    }
    if (canSeeLockLog()) loadLockLogs();
  };

  /* ------------------------------------------------------------- TẠO MỚI */
  window.createNewUser = () => {
    if (!canCreate()) return alertBox("LỖI QUYỀN", "Bạn không có quyền tạo tài khoản!", "🚫");
    const idEl = document.getElementById("new-id"), nEl = document.getElementById("new-name"), pEl = document.getElementById("new-pass");
    const id = (idEl.value || "").toLowerCase().trim().replace(/\s+/g, "");
    const n = (nEl.value || "").trim();
    const p = (pEl.value || "").trim();
    let r = document.getElementById("new-role").value;
    if (!creatableRoles().includes(r)) r = "hs";
    if (!id || !n || !p) return alertBox("THIẾU THÔNG TIN", "Vui lòng điền đủ ID, tên và mật khẩu!", "⚠️");
    if (!/^[a-z0-9._-]+$/.test(id)) return alertBox("ID KHÔNG HỢP LỆ", "ID chỉ gồm chữ thường, số và . _ -", "⚠️");
    if (p.length < 6) return alertBox("MẬT KHẨU YẾU", "Mật khẩu phải từ 6 ký tự!", "⚠️");

    window.db.ref("users/" + id).once("value").then((snap) => {
      if (snap.exists()) return alertBox("TRÙNG ID", `ID '${id}' đã có người sử dụng!`, "❌");
      const app2 = firebase.apps.length > 1 ? firebase.app("App2") : firebase.initializeApp(firebase.app().options, "App2");
      app2.auth().createUserWithEmailAndPassword(id + "@kimminlai.com", p).then(() => {
        app2.auth().signOut();
        window.db.ref("users/" + id).set({ name: n, role: r, isLocked: false, allowPrivate: true }).then(() => {
          window.db.ref("user_passwords/" + id).set({ pass: p });
          idEl.value = ""; nEl.value = ""; pEl.value = "";
          alertBox("THÀNH CÔNG", `Đã tạo tài khoản ${n} (${ROLE_TEXT[r]})!`, "✅");
        });
      }).catch((e) => alertBox("LỖI", e.message, "❌"));
    });
  };

  /* ------------------------------------------------------- MENU THAO TÁC */
  window.openUserActionMenu = (uid) => {
    ensureModals();
    const u = (window.__accUsers && window.__accUsers[uid]) || (window.allUsersMapFull && window.allUsersMapFull[uid]) || {};
    const r = u.role || "hs";
    const head = document.getElementById("acc-sheet-head");
    const acts = document.getElementById("acc-sheet-actions");
    if (!head || !acts) return;

    head.innerHTML = `
      <div style="text-align:center;">
        <img src="${window.escapeHTML(u.avatar || "https://cdn-icons-png.flaticon.com/512/149/149071.png")}" style="width:64px;height:64px;border-radius:50%;object-fit:cover;border:2px solid var(--pink);">
        <div style="font-weight:900;color:var(--pink);font-size:16px;margin-top:8px;">${esc(u.name || uid)}</div>
        <div style="font-size:12px;color:var(--text-light);font-weight:bold;">ID: ${esc(uid.toUpperCase())} • ${ROLE_TEXT[r] || r}</div>
        ${u.isLocked ? `<div style="font-size:12px;color:#FF9800;font-weight:bold;margin-top:5px;">🔒 Đang bị khoá — ${esc(u.lockReason || "Không rõ lý do")}</div>` : ""}
      </div>`;

    let html = "";
    if (canEditInfo(r, uid)) {
      html += `<button class="acc-sheet-btn" style="background:#1877F2;" onclick="window.openAccountEdit('${esc(uid)}')">✏️ Sửa tên &amp; vai trò</button>`;
      html += `<button class="acc-sheet-btn" style="background:#9C27B0;" onclick="window.openAccountPassword('${esc(uid)}')">🔑 Đổi mật khẩu</button>`;
    }
    if (canLock(r, uid)) {
      html += u.isLocked
        ? `<button class="acc-sheet-btn" style="background:#4CAF50;" onclick="window.clickToggleLock('${esc(uid)}','${esc(u.name || uid)}',true)">🔓 Mở khoá tài khoản</button>`
        : `<button class="acc-sheet-btn" style="background:#FF9800;" onclick="window.clickToggleLock('${esc(uid)}','${esc(u.name || uid)}',false)">🔒 Khoá tài khoản</button>`;
    }
    if (canDelete(r, uid)) {
      html += `<button class="acc-sheet-btn" style="background:#dc3545;" onclick="window.clickDelete('${esc(uid)}','${esc(u.name || uid)}')">🗑️ Xoá vĩnh viễn</button>`;
    }
    if (!html) html = `<div class="acc-empty">Bạn không có quyền thao tác với tài khoản này.</div>`;
    acts.innerHTML = html;
    window.toggleModal("acc-sheet-modal", true);
  };

  window.openAccountEdit = (uid) => {
    const u = (window.__accUsers && window.__accUsers[uid]) || {};
    window.toggleModal("acc-sheet-modal", false);
    document.getElementById("acc-edit-uid").value = uid;
    document.getElementById("acc-edit-name").value = u.name || "";
    const roles = isAdmin() ? ["hs", "cuu_hs", "gv", "ql"] : ["hs", "cuu_hs", "gv", "ql"];
    document.getElementById("acc-edit-role").innerHTML = roles.map((r) => `<option value="${r}" ${r === (u.role || "hs") ? "selected" : ""}>${ROLE_TEXT[r]}</option>`).join("");
    window.toggleModal("acc-edit-modal", true);
  };

  window.saveAccountEdit = () => {
    const uid = document.getElementById("acc-edit-uid").value;
    const name = document.getElementById("acc-edit-name").value.trim();
    const newRole = document.getElementById("acc-edit-role").value;
    const u = (window.__accUsers && window.__accUsers[uid]) || {};
    if (!canEditInfo(u.role || "hs", uid)) return alertBox("LỖI QUYỀN", "Hành động bị từ chối!", "🚫");
    if (!name) return alertBox("THIẾU TÊN", "Tên hiển thị không được để trống!", "⚠️");
    window.db.ref("users/" + uid).update({ name, role: newRole }).then(() => {
      window.toggleModal("acc-edit-modal", false);
      toast("✅ Đã cập nhật tài khoản!");
    }).catch((e) => alertBox("LỖI", e.message, "❌"));
  };

  window.openAccountPassword = (uid) => {
    const u = (window.__accUsers && window.__accUsers[uid]) || {};
    window.toggleModal("acc-sheet-modal", false);
    document.getElementById("acc-pass-uid").value = uid;
    document.getElementById("acc-pass-old").value = (window.__accPass && window.__accPass[uid] && window.__accPass[uid].pass) || "";
    document.getElementById("acc-pass-name").innerText = (u.name || uid) + " (" + uid.toUpperCase() + ")";
    document.getElementById("acc-pass-new").value = "";
    window.toggleModal("acc-pass-modal", true);
  };

  window.saveAccountPassword = () => {
    const uid = document.getElementById("acc-pass-uid").value;
    const oldPass = document.getElementById("acc-pass-old").value;
    const newPass = document.getElementById("acc-pass-new").value.trim();
    const u = (window.__accUsers && window.__accUsers[uid]) || {};
    if (!canEditInfo(u.role || "hs", uid)) return alertBox("LỖI QUYỀN", "Hành động bị từ chối!", "🚫");
    if (newPass.length < 6) return alertBox("MẬT KHẨU YẾU", "Mật khẩu mới phải từ 6 ký tự!", "⚠️");
    if (!oldPass) return alertBox("KHÔNG ĐỔI ĐƯỢC", "Hệ thống không lưu mật khẩu cũ của tài khoản này.", "⚠️");
    const app2 = firebase.apps.length > 1 ? firebase.app("App2") : firebase.initializeApp(firebase.app().options, "App2");
    app2.auth().signInWithEmailAndPassword(uid + "@kimminlai.com", oldPass).then((cred) =>
      cred.user.updatePassword(newPass).then(() => {
        app2.auth().signOut();
        return window.db.ref("user_passwords/" + uid).update({ pass: newPass });
      })
    ).then(() => {
      window.toggleModal("acc-pass-modal", false);
      toast("✅ Đã đổi mật khẩu!");
    }).catch((e) => { try { app2.auth().signOut(); } catch (_) {} alertBox("LỖI", e.message, "❌"); });
  };

  /* ------------------------------------------------------- KHOÁ / MỞ KHOÁ */
  window.clickToggleLock = (uid, name, isLocked) => {
    window.toggleModal("acc-sheet-modal", false);
    const u = (window.__accUsers && window.__accUsers[uid]) || {};
    if (!canLock(u.role || "hs", uid)) return alertBox("LỖI QUYỀN", "Hành động bị từ chối!", "🚫");
    if (isLocked) {
      window.db.ref("users/" + uid).update({ isLocked: false, lockReason: null, lockedBy: null, lockedByName: null, lockedAt: null, appealSent: false, appealText: null, appealAt: null, appealTo: null, appealDecision: null, appealReviewBy: null, appealReviewByName: null, appealReviewAt: null }).then(async () => {
        writeLockLog(uid, name, "unlock", "");
        toast("🔓 Đã mở khoá " + name);
        if (window.dismissInboxAlertsFor) await window.dismissInboxAlertsFor(uid);
      });
      return;
    }
    document.getElementById("lock-u-id").value = uid;
    document.getElementById("lock-u-name").innerText = name;
    document.getElementById("lock-reason-input").value = "";
    window.toggleModal("lock-reason-modal", true);
  };

  window.confirmLockUser = () => {
    const uid = document.getElementById("lock-u-id").value;
    const u = (window.__accUsers && window.__accUsers[uid]) || {};
    if (!canLock(u.role || "hs", uid)) return alertBox("LỖI QUYỀN", "Hành động bị từ chối!", "🚫");
    const reason = document.getElementById("lock-reason-input").value.trim() || "Vi phạm nội quy";
    window.db.ref("users/" + uid).update({ isLocked: true, lockReason: reason, lockedBy: (window.session && window.session.id) || null, lockedByName: (window.session && window.session.name) || null, lockedAt: firebase.database.ServerValue.TIMESTAMP, appealSent: false, appealText: null, appealAt: null, appealTo: null, appealDecision: null, appealReviewBy: null, appealReviewByName: null, appealReviewAt: null }).then(async () => {
      writeLockLog(uid, u.name || uid, "lock", reason);
      window.toggleModal("lock-reason-modal", false);
      toast("🔒 Đã khoá tài khoản " + (u.name || uid));
      // Khoá xong thì dọn luôn cảnh báo trong hòm thư của em này
      if (window.dismissInboxAlertsFor) await window.dismissInboxAlertsFor(uid);
    }).catch((e) => alertBox("LỖI", e.message, "❌"));
  };

  function writeLockLog(uid, name, action, reason) {
    if (!window.db) return;
    window.db.ref("lock_logs").push().set({
      uid, name: name || uid, action, reason: reason || "",
      by: (window.session && window.session.id) || "?",
      byName: (window.session && window.session.name) || "?",
      byRole: role(), time: now(),
    }).catch(() => {});
  }

  function loadLockLogs() {
    const card = document.getElementById("acc-lock-log-card");
    const list = document.getElementById("acc-lock-log-list");
    if (!card || !list) return;
    card.classList.remove("hidden");
    if (window._lockLogRef) { try { window._lockLogRef.off(); } catch (e) {} }
    window._lockLogRef = window.db.ref("lock_logs").limitToLast(100);
    window._lockLogRef.on("value", (snap) => {
      const rows = [];
      snap.forEach((c) => rows.push({ key: c.key, ...c.val() }));
      rows.reverse();
      list.innerHTML = rows.length ? rows.map((l) => `
        <div style="display:flex;align-items:center;gap:10px;padding:10px;border-radius:12px;background:var(--card);border:1px solid var(--border);">
          <div style="flex:1;min-width:0;">
            <div style="font-size:13px;font-weight:900;color:${l.action === "lock" ? "#FF9800" : "#4CAF50"};">
              ${l.action === "lock" ? "🔒 KHOÁ" : "🔓 MỞ KHOÁ"} — ${esc(l.name)} <span style="color:var(--text-light);font-weight:bold;font-size:11px;">(${esc(String(l.uid).toUpperCase())})</span>
            </div>
            <div style="font-size:12px;color:var(--text);margin-top:3px;">Người thực hiện: <b>${esc(l.byName)}</b> (${ROLE_TEXT[l.byRole] || esc(l.byRole || "")})</div>
            ${l.reason ? `<div style="font-size:12px;color:var(--text-light);margin-top:2px;">Lý do: ${esc(l.reason)}</div>` : ""}
            <div style="font-size:11px;color:var(--text-light);margin-top:2px;">${fmtTime(l.time)}</div>
          </div>
          <button class="acc-act" style="color:#dc3545;" onclick="window.deleteLockLog('${l.key}')"><i class="fas fa-trash-alt"></i></button>
        </div>`).join("") : `<div class="acc-empty">Chưa có nhật ký khoá tài khoản nào.</div>`;
    });
  }

  window.deleteLockLog = (key) => {
    if (!canSeeLockLog()) return;
    confirmBox("XOÁ DÒNG NHẬT KÝ", "Xoá dòng nhật ký này khỏi bảng theo dõi?", () => {
      window.db.ref("lock_logs/" + key).remove().then(() => toast("🗑️ Đã xoá dòng nhật ký."));
    });
  };

  window.clearLockLogs = () => {
    if (!canSeeLockLog()) return;
    confirmBox("DỌN SẠCH NHẬT KÝ", "Xoá toàn bộ nhật ký khoá tài khoản? Không thể hoàn tác.", () => {
      window.db.ref("lock_logs").remove().then(() => toast("✅ Đã dọn sạch nhật ký.")).catch(() => alertBox("LỖI QUYỀN", "Chỉ Admin mới xoá toàn bộ nhật ký khoá được!", "🚫"));
    });
  };

  /* -------------------------------------------------------------- XOÁ TK */
  const oldClickDelete = window.clickDelete;
  window.clickDelete = (uid, name) => {
    window.toggleModal("acc-sheet-modal", false);
    const u = (window.__accUsers && window.__accUsers[uid]) || {};
    if (!canDelete(u.role || "hs", uid)) return alertBox("LỖI QUYỀN", "Chỉ Admin mới được xoá tài khoản!", "🚫");
    if (typeof oldClickDelete === "function") return oldClickDelete(uid, name);
  };
  const oldConfirmDelete = window.confirmDeleteUser;
  window.confirmDeleteUser = function () {
    if (!isAdmin()) return alertBox("LỖI QUYỀN", "Chỉ Admin mới được xoá tài khoản!", "🚫");
    return oldConfirmDelete.apply(this, arguments);
  };

  /* =====================================================================
     TAB THÔNG BÁO — BẢN LÀM MỚI 2026
     • KHÔNG hiển thị ai là người đăng (ẩn danh tính người gửi).
     • Vẫn phân luồng ĐĂNG theo vai trò và chọn ĐỐI TƯỢNG ĐƯỢC XEM.
     hs    : chỉ xem
     gv    : gửi cho Học sinh, Quản lý
     ql    : gửi cho Tất cả / Học sinh / Giáo viên
     admin : gửi cho tất cả nhóm
     ===================================================================== */
  const TARGETS = { all: "🌐 Tất cả", hs: "🎓 Học sinh", gv: "👨‍🏫 Giáo viên", ql: "🧑‍💼 Quản lý" };
  const MAX_ANN_LEN = 2000;

  const annRoleOf = () => (window.session && window.session.role) || "hs";
  const annIdOf = () => (window.session && window.session.id) || "";
  const annEsc = (s) => (window.escapeHTML ? window.escapeHTML(s) : String(s == null ? "" : s));

  // Đối tượng nhận thông báo theo vai trò người đăng:
  //  admin : tất cả + từng nhóm
  //  ql    : học sinh, giáo viên, quản lý
  //  gv    : học sinh, giáo viên
  //  hs    : không được đăng
  function allowedTargets() {
    const r = annRoleOf();
    if (r === "admin") return ["all", "hs", "gv", "ql"];
    if (r === "ql") return ["hs", "gv", "ql"];
    if (r === "gv") return ["hs", "gv"];
    return [];
  }
  const canPostAnn = () => allowedTargets().length > 0;
  // Chỉ admin / quản lý được gửi CẢNH CÁO; giáo viên chỉ đăng thông báo thường
  const canPostWarn = () => annRoleOf() === "admin" || annRoleOf() === "ql";

  function canRemoveAnn(item) {
    if (!item) return false;
    const r = annRoleOf();
    const me = annIdOf();
    if (r === "admin") return true;
    if (r === "ql") return (item.senderRole || "") !== "admin" || item.senderId === me;
    if (r === "gv") return item.senderId === me;
    return false;
  }

  function annVisibleTo(item, r, me) {
    if (!item) return false;
    const target = item.target || "all";
    return r === "admin" || target === "all" || target === r || target === me || item.senderId === me;
  }

  function annRelTime(ts) {
    const m = Math.round((Date.now() - (ts || 0)) / 60000);
    if (!ts || m < 1) return "vừa xong";
    if (m < 60) return m + " phút trước";
    const h = Math.round(m / 60);
    if (h < 24) return h + " giờ trước";
    const d = Math.round(h / 24);
    if (d === 1) return "hôm qua";
    if (d < 7) return d + " ngày trước";
    const dt = new Date(ts);
    return dt.getDate() + "/" + (dt.getMonth() + 1) + "/" + dt.getFullYear();
  }

  // Khung soạn thu gọn: mở/đóng bằng nút cho đỡ rối tab
  window.toggleAnnComposer = (show) => {
    const zone = document.getElementById("rules-editor-zone");
    const openBtn = document.getElementById("ann-open-composer");
    if (!zone) return;
    if (!canPostAnn()) {
      zone.classList.add("hidden");
      if (openBtn) openBtn.classList.add("hidden");
      return;
    }
    const open = typeof show === "boolean" ? show : zone.classList.contains("hidden");
    zone.classList.toggle("hidden", !open);
    if (openBtn) openBtn.classList.toggle("hidden", open);
    if (open) {
      const input = document.getElementById("rules-input");
      if (input) setTimeout(() => { try { input.focus({ preventScroll: true }); } catch (e) {} }, 60);
    }
  };

  function setupComposer() {
    const zone = document.getElementById("rules-editor-zone");
    const note = document.getElementById("rules-readonly-note");
    const sel = document.getElementById("announce-target");
    const hint = document.getElementById("rules-editor-hint");
    const openBtn = document.getElementById("ann-open-composer");
    const kindWrap = document.getElementById("ann-kind-wrap");
    const kindSel = document.getElementById("announce-kind");
    if (note) note.classList.add("hidden");
    if (!zone || !sel) return;
    const targets = allowedTargets();
    if (!targets.length) {
      zone.classList.add("hidden");
      if (openBtn) openBtn.classList.add("hidden");
      return;
    }
    // Nút "Đăng thông báo" chỉ hiện khi khung soạn đang đóng
    if (openBtn) openBtn.classList.toggle("hidden", !zone.classList.contains("hidden"));
    const prev = sel.value;
    sel.innerHTML = targets.map((k) => `<option value="${k}">${TARGETS[k]}</option>`).join("");
    if (targets.includes(prev)) sel.value = prev;
    // Ẩn chọn "Cảnh cáo" với giáo viên
    if (kindWrap) kindWrap.classList.toggle("hidden", !canPostWarn());
    if (kindSel) {
      const warnOk = canPostWarn();
      if (!warnOk) kindSel.value = "info";
      const warnOpt = kindSel.querySelector('option[value="warn"]');
      if (warnOpt) warnOpt.disabled = !warnOk;
    }
    if (hint) {
      const r = annRoleOf();
      hint.innerText = r === "admin"
        ? "Gửi tới mọi nhóm. Người đăng luôn được ẩn danh."
        : r === "ql"
          ? "Gửi tới Học sinh, Giáo viên hoặc Quản lý. Người đăng luôn được ẩn danh."
          : "Gửi tới Học sinh hoặc Giáo viên. Người đăng luôn được ẩn danh.";
    }
    const input = document.getElementById("rules-input");
    const counter = document.getElementById("ann-counter");
    if (input && counter && !input.__annBound) {
      input.__annBound = true;
      input.setAttribute("maxlength", String(MAX_ANN_LEN));
      const upd = () => { counter.innerText = input.value.length + "/" + MAX_ANN_LEN; };
      input.addEventListener("input", upd);
      upd();
    }
  }

  window.saveAnnouncement = () => {
    const input = document.getElementById("rules-input");
    const sel = document.getElementById("announce-target");
    if (!input) return;
    if (!canPostAnn()) return alertBox("LỖI QUYỀN", "Tài khoản của bạn chỉ được xem thông báo!", "🚫");
    const content = input.value.trim().slice(0, MAX_ANN_LEN);
    if (!content) return alertBox("NHẮC NHỞ", "Vui lòng nhập nội dung thông báo trước khi đăng!", "✏️");
    if (!window.db) return alertBox("LỖI KẾT NỐI", "Cơ sở dữ liệu chưa sẵn sàng!", "❌");
    const targets = allowedTargets();
    let target = sel ? sel.value : targets[0];
    if (!targets.includes(target)) target = targets[0];
    const kindEl = document.getElementById("announce-kind");
    const kind = (canPostWarn() && kindEl && kindEl.value === "warn") ? "warn" : "info";

    const doSend = () => {
      const btn = document.getElementById("ann-send-btn");
      if (btn) { btn.disabled = true; btn.innerText = "ĐANG ĐĂNG..."; }
      window.db.ref("announcements").push().set({
        content,
        target,
        kind,
        timestamp: typeof window.now === "function" ? window.now() : Date.now(),
        // Giữ senderId/senderRole để phân quyền GỠ và cho rule máy chủ kiểm tra,
        // KHÔNG lưu tên người gửi và KHÔNG hiển thị người đăng ở giao diện.
        senderId: annIdOf() || "admin",
        senderRole: annRoleOf() || "admin",
      }).then(() => {
        input.value = "";
        const counter = document.getElementById("ann-counter");
        if (counter) counter.innerText = "0/" + MAX_ANN_LEN;
        if (window.toggleAnnComposer) window.toggleAnnComposer(false);
        toast(kind === "warn" ? "⚠️ Đã gửi cảnh cáo!" : "🚀 Đã đăng thông báo!");
      }).catch((e) => alertBox("LỖI", e.message || String(e), "❌"))
        .finally(() => { if (btn) { btn.disabled = false; btn.innerText = "ĐĂNG"; } });
    };

    if (kind === "warn") {
      confirmBox("GỬI CẢNH CÁO", "Cảnh cáo sẽ hiện nổi bật và tự hiện bảng cảnh cáo khi học sinh đăng nhập. Gửi ngay?", doSend);
    } else {
      doSend();
    }
  };

  // ===== Hỗ trợ cảnh cáo học sinh (dùng chung cho tab + bảng cảnh cáo) =====
  const isStudentRole = (r) => r === "hs" || r === "cuu_hs";
  const annAckKey = (uid) => "annWarnAck_" + uid;
  const annAckList = (uid) => {
    try {
      const a = JSON.parse(localStorage.getItem(annAckKey(uid)) || "[]");
      return Array.isArray(a) ? a : [];
    } catch (e) { return []; }
  };
  const annSaveAck = (uid, arr) => {
    try { localStorage.setItem(annAckKey(uid), JSON.stringify(arr)); } catch (e) { /* bỏ qua */ }
  };
  const annWarnVisible = (list) => {
    const r = annRoleOf();
    const me = annIdOf();
    return (list || []).filter((it) => it && it.kind === "warn"
      && annVisibleTo(it, r, me) && it.senderId !== me);
  };

  // Không còn bộ lọc gây rối: giữ hàm rỗng để tương thích code cũ
  window.setAnnouncementFilter = () => {};

  function checkStudentWarnings() {
    const r = annRoleOf();
    const me = annIdOf();
    const modal = document.getElementById("student-warn-modal");
    if (!isStudentRole(r)) {
      if (modal) { modal.classList.add("hidden"); modal.__warnIds = null; }
      document.body.classList.remove("warn-modal-open");
      return;
    }
    const acked = annAckList(me);
    const pending = annWarnVisible(window._annList || []).filter((it) => acked.indexOf(it.id) === -1);
    if (!modal) return;
    if (!pending.length) {
      if (!modal.classList.contains("hidden")) {
        modal.classList.add("hidden");
        modal.__warnIds = null;
        document.body.classList.remove("warn-modal-open");
      }
      return;
    }
    const listEl = document.getElementById("student-warn-list");
    const sub = document.getElementById("student-warn-sub");
    const sorted = pending.slice().sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
    if (listEl) {
      listEl.innerHTML = sorted.map((w, i) => `
        <div class="swarn-item">
          <div class="swarn-item-top">
            <span class="swarn-item-badge">⚠️ CẢNH CÁO${sorted.length > 1 ? " #" + (sorted.length - i) : ""}</span>
            <span class="swarn-item-time">${annRelTime(w.timestamp)}</span>
          </div>
          <div class="swarn-item-body">${annEsc(w.content || "")}</div>
        </div>`).join("");
      listEl.scrollTop = 0;
    }
    if (sub) {
      sub.innerText = sorted.length > 1
        ? `Em có ${sorted.length} cảnh cáo chưa đọc từ ban quản trị.`
        : "Em có cảnh cáo chưa đọc từ ban quản trị.";
    }
    modal.__warnIds = sorted.map((w) => w.id);
    const wasHidden = modal.classList.contains("hidden");
    modal.classList.remove("hidden");
    document.body.classList.add("warn-modal-open");
    if (wasHidden) {
      const btn = modal.querySelector(".swarn-ack-btn");
      if (btn) setTimeout(() => { try { btn.focus({ preventScroll: true }); } catch (e) {} }, 90);
    }
  }
  window.checkStudentWarnings = checkStudentWarnings;

  let warnAckBusy = false;
  window.ackStudentWarnings = () => {
    if (warnAckBusy) return;
    warnAckBusy = true;
    try {
      const modal = document.getElementById("student-warn-modal");
      const me = annIdOf();
      const ids = (modal && modal.__warnIds) || [];
      if (ids.length && me) {
        const acked = annAckList(me);
        ids.forEach((id) => { if (acked.indexOf(id) === -1) acked.push(id); });
        while (acked.length > 300) acked.shift();
        annSaveAck(me, acked);
        try {
          const warnTs = (window._annList || []).filter((it) => it && it.kind === "warn").map((it) => it.timestamp || 0);
          const maxTs = Math.max(Date.now(), ...warnTs);
          localStorage.setItem("annSeen_" + me, String(maxTs));
        } catch (e) { /* bỏ qua */ }
      }
      if (modal) { modal.classList.add("hidden"); modal.__warnIds = null; }
      document.body.classList.remove("warn-modal-open");
      if (typeof window.__renderAnn === "function") window.__renderAnn();
      const tick = document.getElementById("rules-noti-dot");
      if (tick) tick.classList.add("hidden");
      const mdot = document.getElementById("main-warn-dot");
      if (mdot) mdot.classList.add("hidden");
      if (typeof window.showToast === "function") window.showToast("✅ Đã xác nhận đọc cảnh cáo");
    } finally {
      setTimeout(() => { warnAckBusy = false; }, 250);
    }
  };

  // Chấm đỏ nháy trên mục Thông báo (nav-rules) + nút 3 gạch
  function updateAnnDots(list) {
    try {
      const myRole = annRoleOf();
      const myId = annIdOf();
      const rulesPane = document.getElementById("tab-rules");
      const rulesTabOpen = !!(rulesPane && !rulesPane.classList.contains("hidden"));
      const warnings = annWarnVisible(list || window._annList || []);
      // Kháng cáo mở khoá gửi tới chính mình (người khoá) — chấm đỏ tương tự cảnh cáo
      const appeals = (list || window._annList || []).filter((it) => it && it.kind === "info" && String(it.content || "").startsWith("🆘 KHÁNG CÁO") && it.target === myId && it.senderId !== myId);
      const seenAt = Number(localStorage.getItem("annSeen_" + myId) || 0);
      let unread = false;
      if (rulesTabOpen && warnings.length) {
        // Đang mở tab Thông báo = đã xem cảnh cáo
        if (isStudentRole(myRole)) {
          if (myId) {
            const acked = annAckList(myId);
            let changed = false;
            warnings.forEach((w) => { if (acked.indexOf(w.id) === -1) { acked.push(w.id); changed = true; } });
            if (changed) { while (acked.length > 300) acked.shift(); annSaveAck(myId, acked); }
          }
        } else {
          const maxTs = Math.max(Date.now(), ...warnings.map((w) => w.timestamp || 0), ...appeals.map((w) => w.timestamp || 0));
          if (maxTs > seenAt) localStorage.setItem("annSeen_" + myId, String(maxTs));
        }
      } else if (!rulesTabOpen) {
        if (isStudentRole(myRole)) {
          const acked = annAckList(myId);
          unread = warnings.some((w) => acked.indexOf(w.id) === -1);
        } else {
          unread = warnings.some((w) => (w.timestamp || 0) > seenAt) || appeals.some((w) => (w.timestamp || 0) > seenAt);
        }
      }
      const dot = document.getElementById("rules-noti-dot");
      if (dot) dot.classList.toggle("hidden", !unread);
      const mdot = document.getElementById("main-warn-dot");
      if (mdot) mdot.classList.toggle("hidden", !(unread && isStudentRole(myRole)));
    } catch (e) { /* bỏ qua */ }
  }

  window.loadAnnouncements = () => {
    const display = document.getElementById("rules-display");
    if (!display || !window.db) return;
    setupComposer();
    // Dọn bộ lọc cũ nếu còn sót lại trong DOM
    const oldBar = document.getElementById("ann-filter-bar");
    if (oldBar) oldBar.remove();

    if (window._annRef) { try { window._annRef.off(); } catch (e) {} }
    window._annRef = window.db.ref("announcements").limitToLast(200);
    window._annRef.on("value", (snap) => {
      const data = snap.val() || {};
      const list = Object.keys(data).map((k) => ({ id: k, ...data[k] }))
        .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
      window._annList = list;

      window.__renderAnn = () => {
        const myRole = annRoleOf();
        const myId = annIdOf();
        const staff = canPostAnn();
        // Cảnh cáo luôn xếp trên, sau đó mới tới thông báo mới nhất
        const sorted = list.slice().sort((a, b) =>
          ((b.kind === "warn") - (a.kind === "warn")) || ((b.timestamp || 0) - (a.timestamp || 0)));
        let html = "";
        sorted.forEach((item) => {
          if (!annVisibleTo(item, myRole, myId)) return;
          const isWarn = item.kind === "warn";
          const target = item.target || "all";
          let pill;
          if (isWarn) {
            pill = `<span class="ann-badge warn">⚠️ Cảnh cáo</span>`;
          } else if (staff) {
            pill = `<span class="ann-badge">${TARGETS[target] || "✉️ Riêng bạn"}</span>`;
          } else {
            pill = `<span class="ann-badge">${target === myId ? "✉️ Riêng bạn" : "📢 Thông báo"}</span>`;
          }
          const canRemove = canRemoveAnn(item);
          const isAppeal = item.kind === "info" && String(item.content || "").startsWith("🆘 KHÁNG CÁO");
          let appealActions = "";
          if (isAppeal && (item.target === myId || myRole === "admin")) {
            const tu = (window.allUsersMapFull && window.allUsersMapFull[item.senderId]) || {};
            if (tu.isLocked && tu.appealSent && !tu.appealDecision) {
              appealActions = `<div class="ann-appeal-actions"><button type="button" class="ann-appeal-ok" onclick="window.reviewAppeal('${window.escapeHTML(window.jsStr(item.senderId))}', true)">🔓 MỞ KHOÁ</button><button type="button" class="ann-appeal-no" onclick="window.reviewAppeal('${window.escapeHTML(window.jsStr(item.senderId))}', false)">🚫 GIỮ KHOÁ</button></div>`;
            } else if (tu.appealDecision === "rejected") {
              appealActions = `<div class="ann-appeal-done">🚫 Đã giữ khoá${tu.appealReviewByName ? " — xử lý bởi " + annEsc(tu.appealReviewByName) : ""}</div>`;
            }
          }
          html += `
          <div class="ann-card${isWarn ? " ann-warn" : ""}">
            <div class="ann-card-top">
              ${pill}
              <div class="ann-card-tools">
                <span class="ann-time">${annRelTime(item.timestamp)}</span>
                ${canRemove ? `<button type="button" class="ann-del" title="Gỡ thông báo" aria-label="Gỡ thông báo" onclick="window.deleteAnnouncement('${annEsc(item.id)}')"><i class="fas fa-trash-alt" aria-hidden="true"></i></button>` : ""}
              </div>
            </div>
            <div class="ann-body">${annEsc(item.content || "")}</div>
            ${appealActions}
          </div>`;
        });
        display.innerHTML = html || `<div class="ann-empty"><div class="ann-empty-icon" aria-hidden="true">📭</div>Chưa có thông báo nào.</div>`;
        updateAnnDots(list);
      };
      window.__renderAnn();
      checkStudentWarnings();
    });
  };

  // Duyệt kháng cáo ngay trên thẻ thông báo: người khoá (hoặc Boss) mở khoá / giữ khoá kèm lý do
  window.reviewAppeal = (uid, approve) => {
    if (!window.db || !window.session || !uid || uid === 'admin') return;
    const myRole = annRoleOf();
    const myId = annIdOf();
    const userRef = window.db.ref('users/' + uid);
    userRef.once('value').then(async (snap) => {
      const u = (snap && snap.val()) || {};
      const canReview = myRole === 'admin' || u.lockedBy === myId || u.appealTo === myId;
      if (!canReview) return alertBox("LỖI QUYỀN", "Chỉ người đã khoá tài khoản này mới duyệt được kháng cáo!", "🚫");
      if (!u.isLocked || !u.appealSent || u.appealDecision) {
        if (typeof window.__renderAnn === "function") window.__renderAnn();
        return toast("Kháng cáo này đã được xử lý hoặc tài khoản không còn bị khoá.");
      }
      if (approve) {
        confirmBox("MỞ KHOÁ TÀI KHOẢN", "Mở khoá cho tài khoản " + uid + "?", async () => {
          try {
            await userRef.update({
              isLocked: false, lockReason: null, lockedBy: null, lockedByName: null, lockedAt: null,
              appealSent: false, appealText: null, appealAt: null, appealTo: null,
              appealDecision: null, appealReviewBy: null, appealReviewByName: null, appealReviewAt: null
            });
            try { window.db.ref('lock_logs').push({ uid, name: u.name || uid, action: 'unlock', reason: 'Mở khoá qua duyệt kháng cáo', by: myId, byName: window.session.name || myId, byRole: myRole, time: typeof window.now === 'function' ? window.now() : Date.now() }).catch(() => {}); } catch (e) {}
            if (typeof window.dismissInboxAlertsFor === 'function') { try { await window.dismissInboxAlertsFor(uid); } catch (e) {} }
            toast("🔓 Đã mở khoá " + uid);
            if (typeof window.__renderAnn === "function") window.__renderAnn();
          } catch (e) { alertBox("LỖI", (e && e.message) || String(e), "❌"); }
        });
      } else {
        let reason = '';
        try { reason = window.prompt ? String(window.prompt('Lý do giữ khoá (học sinh sẽ thấy khi đăng nhập lại):', u.lockReason || '') || '') : ''; } catch (e) { reason = ''; }
        try {
          const upd = {
            appealDecision: 'rejected',
            appealReviewBy: myId,
            appealReviewByName: window.session.name || myId,
            appealReviewAt: firebase.database.ServerValue.TIMESTAMP
          };
          const rr = reason.trim().slice(0, 500);
          if (rr) upd.lockReason = rr;
          await userRef.update(upd);
          toast("Đã giữ khoá tài khoản " + uid);
          if (typeof window.__renderAnn === "function") window.__renderAnn();
        } catch (e) { alertBox("LỖI", (e && e.message) || String(e), "❌"); }
      }
    }).catch((e) => alertBox("LỖI", (e && e.message) || String(e), "❌"));
  };

  window.deleteAnnouncement = (id) => {
    if (!id || !window.db) return;
    const r = annRoleOf();
    if (isStudentRole(r) || !canPostAnn()) {
      return alertBox("LỖI QUYỀN", "Tài khoản của bạn không được gỡ thông báo!", "🚫");
    }
    const ask = (item) => {
      if (!canRemoveAnn(item || {})) {
        return alertBox("LỖI QUYỀN", "Bạn không được gỡ thông báo này!", "🚫");
      }
      confirmBox("GỠ THÔNG BÁO", "Bạn chắc chắn muốn gỡ thông báo này?", () => {
        window.db.ref("announcements/" + id).remove()
          .then(() => toast("🗑️ Đã gỡ thông báo!"))
          .catch((e) => alertBox("THẤT BẠI", e.message || String(e), "⚠️"));
      });
    };
    const cached = (window._annList || []).find((it) => it.id === id);
    if (cached) return ask(cached);
    window.db.ref("announcements/" + id).once("value")
      .then((snap) => ask(snap.val() || {}))
      .catch((e) => alertBox("LỖI", e.message || String(e), "❌"));
  };

  /* =====================================================================
     TAB THEO DÕI — nút LÀM MỚI nạp lại đủ 3 bảng và báo kết quả rõ ràng
     ===================================================================== */
  window.refreshTracking = () => {
    const btn = document.getElementById("btn-refresh-track");
    if (!window.db) return alertBox("LỖI KẾT NỐI", "Cơ sở dữ liệu chưa sẵn sàng!", "❌");
    if (btn) { btn.innerHTML = "⏳ Đang quét..."; btn.disabled = true; }
    Promise.all([
      window.db.ref("tracking").once("value"),
      window.db.ref("grade_logs").limitToLast(50).once("value"),
      window.db.ref("inbox").once("value"),
    ]).then(([tSnap]) => {
      if (typeof window.renderTrackingTable === "function") window.renderTrackingTable(tSnap);
      let online = 0;
      const d = tSnap.val() || {};
      Object.keys(d).forEach((k) => { if (d[k] && d[k].status === "online") online++; });
      toast(`✅ Đã cập nhật — ${online} người đang online`);
    }).catch((e) => alertBox("LỖI", e.message, "❌"))
      .finally(() => { if (btn) { btn.innerHTML = "🔄 LÀM MỚI"; btn.disabled = false; } });
  };

  /* ------------------------------------------------- KÍCH HOẠT SAU KHI VÀO */
  const oldEnterApp = window.enterApp;
  window.enterApp = function () {
    const out = oldEnterApp ? oldEnterApp.apply(this, arguments) : undefined;
    try {
      ensureModals();
      fillCreateRoleSelect();
      setupComposer();
      window.loadAnnouncements();
      if (typeof window.checkStudentWarnings === "function") window.checkStudentWarnings();
      if (canSeeAccountTab()) window.loadUsers();
      const prevTab = window.switchTab;
      if (!window.__accTabHooked) {
        window.__accTabHooked = true;
        window.switchTab = (id) => {
          if (typeof prevTab === "function") prevTab(id);
          if (id === "users" && canSeeAccountTab()) window.loadUsers();
        };
      }
      const navUsers = document.getElementById("nav-users");
      if (navUsers && !canSeeAccountTab()) navUsers.classList.add("hidden");
    } catch (e) { console.warn("[patch] enterApp:", e); }
    return out;
  };
})();
/* =========================================================================
   BẢN VÁ 2: ĐỌC ẨN CHỈ DÀNH CHO ADMIN • MƯỢT & KHÔNG NHẤP NHÁY
   ========================================================================= */
(() => {
  const $ = (id) => document.getElementById(id);
  const isBoss = () => !!(window.session && window.session.role === "admin");
  const toast = (m) => (window.showToast ? window.showToast(m) : console.log(m));

  /* --------------------------------------- ĐIỀU PHỐI KÊNH CHAT (2 KÊNH) */
  window.openChatChannel = (type) => {
    if (type === "spy" && !isBoss()) type = "private";

    const btns = { global: "btn-chat-global", private: "btn-chat-private", spy: "btn-chat-spy" };
    Object.keys(btns).forEach((k) => {
      const b = $(btns[k]);
      if (!b) return;
      const on = k === type;
      b.style.background = on ? "var(--pink)" : "var(--border)";
      b.style.color = on ? "#fff" : (k === "spy" ? "#dc3545" : "var(--text)");
    });

    const spyBtn = $("btn-chat-spy");
    if (spyBtn) spyBtn.classList[isBoss() ? "remove" : "add"]("hidden");

    ["chat-global-zone", "chat-private-zone", "admin-spy-zone"].forEach((z) => {
      const el = $(z); if (el) el.classList.add("hidden");
    });

    if (type === "global") {
      const g = $("chat-global-zone");
      if (g) { g.classList.remove("hidden"); window.loadGlobalChat(); }
      return;
    }

    if (type === "spy") {
      const s = $("admin-spy-zone");
      if (s) s.classList.remove("hidden");
      window.loadAdminSpy();
      return;
    }

    // private
    const p = $("chat-private-zone");
    if (!p) return;
    p.classList.remove("hidden");
    const hasConvo = !!window.currentPrivateConvo;
    const sView = $("private-search-view");
    const cArea = $("private-chat-area");
    if (sView) sView.classList[hasConvo ? "add" : "remove"]("hidden");
    if (cArea) cArea.classList[hasConvo ? "remove" : "add"]("hidden");
    if (!hasConvo && typeof window.renderRecentChats === "function") window.renderRecentChats();
  };

  /* ------------------------------- 3. TRUNG TÂM ĐỌC ẨN — CHỈ ADMIN, MƯỢT   */
  window.loadAdminSpy = () => {
    if (!isBoss()) {
      const s = $("admin-spy-zone"); if (s) s.classList.add("hidden");
      return;
    }
    if (window._spyListRef) { try { window._spyListRef.off(); } catch (e) {} }
    window._spyListRef = window.db.ref("chat_streaks");
    window._spyListRef.on("value", (snap) => {
      const list = $("admin-convo-list");
      if (!list) return;
      let html = "";
      snap.forEach((child) => {
        const convoId = child.key;
        if (!convoId || convoId.startsWith("grp_") || !convoId.includes("_")) return;
        const ids = convoId.split("_");
        const nm = (i) => (window.allUsersMap && window.allUsersMap[i] && window.allUsersMap[i].name) || i;
        html += `<button class="spy-convo-item card shadow-lux" style="text-align:left;width:100%;border:none;padding:14px;cursor:pointer;border-left:4px solid #dc3545;background:var(--card);"
          onclick="window.spyPrivateChat('${window.escapeHTML(window.jsStr(ids[0]))}','${window.escapeHTML(window.jsStr(ids[1]))}')">
          <div style="font-weight:bold;color:var(--pink);">${window.escapeHTML(String(nm(ids[0])))} 💬 ${window.escapeHTML(String(nm(ids[1])))}</div>
          <div style="font-size:11px;color:#888;">${ids[0].toUpperCase()} &amp; ${ids[1].toUpperCase()}</div>
        </button>`;
      });
      // chỉ ghi lại DOM khi nội dung thật sự đổi -> hết nhấp nháy
      const next = html || '<p style="text-align:center;color:#888;">Chưa có hội thoại nào.</p>';
      if (list.dataset.sig !== next) { list.dataset.sig = next; list.innerHTML = next; }
    });
  };

  window.spyPrivateChat = (id1, id2) => {
    if (!isBoss()) return toast("🚫 Chỉ Admin mới được đọc ẩn");
    const convoId = typeof window.getConvoId === "function"
      ? window.getConvoId(id1, id2) : [id1, id2].sort().join("_");

    window.isSpying = true;
    window.currentPrivateConvo = "";
    const s = $("admin-spy-zone"); if (s) s.classList.add("hidden");
    const pz = $("chat-private-zone"); if (pz) pz.classList.remove("hidden");
    const sv = $("private-search-view"); if (sv) sv.classList.add("hidden");
    const ca = $("private-chat-area"); if (ca) ca.classList.remove("hidden");
    const iz = $("private-chat-input-zone"); if (iz) iz.classList.add("hidden");
    const ti = $("private-chat-title");
    if (ti) ti.innerText = "🕵️ Đọc ẩn: " + id1.toUpperCase() + " & " + id2.toUpperCase();
    const nick = $("nickname-chat-btn"); if (nick) nick.classList.add("hidden");
    const notice = $("stranger-message-notice");
    if (notice) {
      notice.classList.remove("hidden");
      notice.innerHTML = "Chế độ ĐỌC ẨN — đối phương không thấy bạn online, không mất dấu 'chưa đọc'.";
    }

    const box = $("private-chat-box");
    if (box) box.innerHTML = '<div style="text-align:center;color:#888;margin-top:20px;">Đang tải…</div>';

    if (window.currentChatRef) { try { window.currentChatRef.off(); } catch (e) {} }
    window.currentChatRef = window.db.ref("chat/private/" + convoId).limitToLast(80);

    let first = true;
    const atBottom = () => box && (box.scrollHeight - box.scrollTop - box.clientHeight) < 80;

    window.currentChatRef.on("child_added", (snap) => {
      if (!box) return;
      if (first) { box.innerHTML = ""; first = false; }
      const stick = atBottom() || box.childElementCount === 0;
      box.insertAdjacentHTML("beforeend", window.renderMessage(snap.val(), snap.val().id === id1, snap.key, "private", convoId));
      if (stick) box.scrollTop = box.scrollHeight;
    });
    window.currentChatRef.on("child_changed", (snap) => {
      const el = $("msg-" + snap.key);
      if (el) el.outerHTML = window.renderMessage(snap.val(), snap.val().id === id1, snap.key, "private", convoId);
    });
    window.currentChatRef.on("child_removed", (snap) => {
      const el = $("msg-" + snap.key); if (el) el.remove();
    });
    setTimeout(() => { if (box && first) box.innerHTML = '<div style="text-align:center;color:#888;margin-top:20px;">Chưa có tin nhắn.</div>'; }, 1500);
  };

  /* -------------------------------- 4. THOÁT CHAT RIÊNG / THOÁT ĐỌC ẨN     */
  window.closePrivateChat = () => {
    const wasSpy = window.isSpying;
    if (window.currentChatRef) { try { window.currentChatRef.off(); } catch (e) {} }
    window.currentChatRef = null;
    window.currentPrivateConvo = "";
    window.isSpying = false;
    const ca = $("private-chat-area"); if (ca) ca.classList.add("hidden");
    const iz = $("private-chat-input-zone"); if (iz) iz.classList.remove("hidden");
    const nick = $("nickname-chat-btn"); if (nick) nick.classList.remove("hidden");
    const notice = $("stranger-message-notice"); if (notice) notice.classList.add("hidden");
    window.openChatChannel(wasSpy && isBoss() ? "spy" : "private");
  };

  /* -------------------------------- 5. LỌC DANH SÁCH ĐỌC ẨN (không nháy)   */
  window.filterAdminSpy = (el) => {
    const kw = (el && el.value ? el.value : "").toLowerCase().trim();
    document.querySelectorAll("#admin-convo-list .spy-convo-item").forEach((it) => {
      it.style.display = it.innerText.toLowerCase().includes(kw) ? "" : "none";
    });
  };

  /* -------------------------------- 6. GẮN LẠI SAU KHI VÀO APP             */
  const prevEnter = window.enterApp;
  window.enterApp = function () {
    const out = prevEnter ? prevEnter.apply(this, arguments) : undefined;
    setTimeout(() => {
      try {
        const spyBtn = $("btn-chat-spy");
        if (spyBtn) spyBtn.classList[isBoss() ? "remove" : "add"]("hidden");
        const navAvatar = $("nav-avatar");
        if (navAvatar) navAvatar.remove();
        window.openChatChannel("global");
      } catch (e) { console.warn("[patch2]", e); }
    }, 300);
    return out;
  };
})();

/* =========================================================================
   PHẦN AN TOÀN DỮ LIỆU (chống mất dữ liệu) — chạy sau cùng
   Tự động sao lưu vào node "backups/<mốc thời gian>" TRƯỚC khi xoá diện rộng.
   ========================================================================= */
(function () {
  "use strict";

  const stamp = () => {
    const d = new Date();
    const p = (n) => (n < 10 ? "0" + n : "" + n);
    return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
  };

  // Sao lưu 1 danh sách node sang backups/<ts>/...
  window.backupNodes = async function (nodes, label) {
    if (!window.db) throw new Error("Chưa kết nối cơ sở dữ liệu");
    const key = (label || "backup") + "_" + stamp();
    const data = {};
    for (const node of nodes) {
      try {
        const snap = await window.db.ref(node).once("value");
        const val = snap.val();
        if (val !== null && val !== undefined) data[node.replace(/\//g, "__")] = val;
      } catch (e) {
        console.warn("[backup] không đọc được", node, e);
      }
    }
    const createdAt = typeof window.now === "function" ? window.now() : Date.now();
    const by = (window.session && window.session.id) || "unknown";
    let sizeBytes = 0;
    try { sizeBytes = JSON.stringify(data).length; } catch (e) {}
    const meta = { createdAt, by, label: label || "backup", sizeBytes };

    // Ghi bản sao lưu + metadata cùng lúc để danh sách "Xem bản sao lưu" luôn thấy ngay
    try {
      const payload = {};
      payload["backups/" + key] = { createdAt, by, label: label || "backup", data };
      payload["backups_meta/" + key] = meta;
      await window.db.ref().update(payload);
    } catch (e) {
      // Dự phòng: rules cũ chưa cho ghi backups_meta thì vẫn ghi backups
      await window.db.ref("backups/" + key).set({ createdAt, by, label: label || "backup", data });
      try { await window.db.ref("backups_meta/" + key).set(meta); } catch (e2) { /* bỏ qua */ }
    }
    // Làm mới danh sách nếu đang mở
    try {
      const list = document.getElementById("dm-backup-list");
      if (list && !list.classList.contains("hidden") && typeof window.dmLoadBackups === "function") window.dmLoadBackups();
    } catch (e) {}
    return key;
  };

  // Tải toàn bộ dữ liệu ra file JSON trên máy (nút "Xuất file JSON")
  // Bao gồm cả các bản sao lưu (backups) — nơi lưu dữ liệu đã bị xoá trước đó.
  window.exportAllData = async function () {
    if (!window.isAdminLevel || !window.isAdminLevel()) {
      return window.showCustomAlert("KHÔNG CÓ QUYỀN", "Chỉ quản lý mới được xuất dữ liệu!", "🔒");
    }
    const isBoss = !!(window.isBoss && window.isBoss());
    const nodes = ["users", "user_passwords", "grades", "grade_logs", "tracking", "friends",
      "chat", "chat_streaks", "groups", "inbox", "replies", "announcements",
      "attendance_data", "attendance_weeks", "nicknames", "deleted_logs", "lock_logs", "config", "ai_logs",
      "payments", "payment_history", "chat_participants", "stranger_message_locks", "recent_chats",
      "typing", "unread", "warn_counts"];
    // Chỉ Boss mới đọc được backups/backups_meta theo rules
    if (isBoss) nodes.push("backups", "backups_meta", "secrets");
    try {
      const dump = {
        _meta: {
          app: "Lop Hoc Cong Giao",
          exportedAt: new Date().toISOString(),
          exportedBy: (window.session && window.session.id) || "",
          build: window.APP_BUILD || "",
        }
      };
      for (const n of nodes) {
        try {
          const snap = await window.db.ref(n).once("value");
          dump[n] = snap.val();
        } catch (e) {
          dump[n] = null;
          dump._meta.errors = dump._meta.errors || {};
          dump._meta.errors[n] = (e && e.message) || "error";
        }
      }
      const blob = new Blob([JSON.stringify(dump, null, 2)], { type: "application/json" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "sao-luu-lop-hoc-" + stamp() + ".json";
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      if (window.showToast) window.showToast("✅ Đã tải file sao lưu về máy!");
    } catch (e) {
      window.showCustomAlert("LỖI SAO LƯU", e.message, "❌");
    }
  };

  // Xuất 1 bản sao lưu cụ thể ra file JSON (nút "TẢI" trong Xem bản sao lưu)
  window.exportBackupFile = async function (key) {
    if (!window.isBoss || !window.isBoss()) {
      return window.showCustomAlert("KHÔNG CÓ QUYỀN", "Chỉ Boss mới được xuất bản sao lưu!", "🔒");
    }
    try {
      const snap = await window.db.ref("backups/" + key).once("value");
      if (!snap.exists()) return window.showCustomAlert("KHÔNG TÌM THẤY", "Bản sao lưu không tồn tại hoặc đã bị xoá.", "⚠️");
      const val = snap.val() || {};
      const blob = new Blob([JSON.stringify({ key, createdAt: val.createdAt, by: val.by, label: val.label, data: val.data || {} }, null, 2)], { type: "application/json" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "ban-sao-luu-" + key + ".json";
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      if (window.showToast) window.showToast("✅ Đã tải bản sao lưu " + key);
    } catch (e) {
      window.showCustomAlert("LỖI XUẤT BẢN SAO LƯU", (e && e.message) || "Không xuất được!", "❌");
    }
  };

  // Bọc lệnh "ném bom": sao lưu trước khi xoá
  const HARD_RESET_NODES = ["users", "user_passwords", "uid_map", "grades", "grade_logs", "tracking", "friends",
    "chat", "chat_streaks", "groups", "inbox", "replies", "announcements",
    "attendance_data", "attendance_weeks", "nicknames", "deleted_logs", "lock_logs", "config", "ai_logs",
    "chat_participants", "stranger_message_locks", "recent_chats", "payments", "payment_history",
    "typing", "unread", "warn_counts"];

  const prevHardReset = window.executeHardReset;
  window.executeHardReset = async function () {
    if (!window.session || !window.isAdminLevel()) {
      return window.showCustomAlert("LỖI BẢO MẬT", "Hành động bị từ chối!", "🚨");
    }
    try {
      const key = await window.backupNodes(HARD_RESET_NODES, "hard_reset");
      if (window.showToast) window.showToast("💾 Đã sao lưu trước khi xoá: " + key);
    } catch (e) {
      return window.showCustomAlert("DỪNG LẠI", "Không sao lưu được nên KHÔNG xoá dữ liệu: " + e.message, "🛑");
    }
    return prevHardReset ? prevHardReset.apply(this, arguments) : undefined;
  };

  const prevClearLogs = window.clearGradeLogs;
  window.clearGradeLogs = function () {
    if (!window.isAdminLevel || !window.isAdminLevel()) {
      return window.showCustomAlert("CẢNH BÁO", "Chỉ quản lý mới có quyền dọn lịch sử sửa điểm!", "🚨");
    }
    window.backupNodes(["grade_logs"], "grade_logs")
      .then(() => prevClearLogs && prevClearLogs.apply(window, []))
      .catch((e) => window.showCustomAlert("DỪNG LẠI", "Không sao lưu được: " + e.message, "🛑"));
  };

  // Phục hồi từ bản sao lưu (chỉ Boss)
  window.restoreBackup = function (key) {
    if (!window.isBoss || !window.isBoss()) {
      return window.showCustomAlert("KHÔNG CÓ QUYỀN", "Chỉ Boss mới được phục hồi dữ liệu!", "🔒");
    }
    if (!key) return;
    window.showCustomConfirm("PHỤC HỒI DỮ LIỆU", "Ghi dữ liệu từ bản sao lưu " + key + " trở lại hệ thống?", async () => {
      try {
        const snap = await window.db.ref("backups/" + key + "/data").once("value");
        const data = snap.val() || {};
        for (const k of Object.keys(data)) {
          await window.db.ref(k.replace(/__/g, "/")).set(data[k]);
        }
        window.showCustomAlert("THÀNH CÔNG", "Đã phục hồi dữ liệu từ " + key, "✅");
      } catch (e) {
        window.showCustomAlert("LỖI PHỤC HỒI", e.message, "❌");
      }
    });
  };

  // Cảnh báo khi đang gõ dở mà thoát trang (tránh mất nội dung)
  window.addEventListener("beforeunload", function (e) {
    const dirty = Array.from(document.querySelectorAll("textarea, input[type=text]"))
      .some((el) => !el.closest(".hidden") && el.value && el.value.trim().length > 40 && el.dataset.noWarn !== "1");
    if (dirty) { e.preventDefault(); e.returnValue = ""; return ""; }
  });
})();



/* =========================================================================
   BẢN ỔN ĐỊNH CUỐI — đồng bộ đúng tên tab, đúng chức năng và làm mới dữ liệu
   ========================================================================= */
(function () {
  "use strict";

  const previousSwitchTab = window.switchTab;
  let activeTab = "";
  const tabLoaders = {
    myprofile: ["loadMyProfileTab"],
    connect: ["loadUsers", "loadFriendRequests"],
    chat: ["loadAnnouncements"],
    personal: ["loadRealtime"],
    manage: ["loadMasterGrades"],
    attendance: ["loadAttendanceSessions"],
    payments: ["loadPayments"],
    rules: ["loadAnnouncements"],
    tracking: ["loadTracking"],
    users: ["loadUsers"],
    pincenter: ["loadPinCenter"],
  };

  function runTabLoaders(id) {
    if (!window.session || !window.db) return;
    (tabLoaders[id] || []).forEach((name) => {
      try {
        if (typeof window[name] === "function") window[name]();
      } catch (error) {
        console.error("[tab loader]", id, name, error);
        if (typeof window.showToast === "function") window.showToast("⚠️ Không thể tải dữ liệu tab này");
      }
    });
  }

  window.switchTab = function (id) {
    const pane = document.getElementById("tab-" + id);
    if (!pane) {
      console.warn("[switchTab] Không tìm thấy tab:", id);
      if (typeof window.showCustomAlert === "function") {
        window.showCustomAlert("KHÔNG MỞ ĐƯỢC TAB", "Mục này chưa có nội dung tương ứng.", "⚠️");
      }
      return;
    }
    if (typeof previousSwitchTab === "function") previousSwitchTab(id);
    activeTab = id;
    if (id !== 'payments' && typeof window.unloadPayments === 'function') window.unloadPayments();
    runTabLoaders(id);
  };

  // Nút LÀM MỚI phải đọc lại toàn bộ dữ liệu của tab Theo dõi.
  window.refreshTracking = async function () {
    const btn = document.getElementById("btn-refresh-track");
    if (!window.db) {
      if (typeof window.showCustomAlert === "function") window.showCustomAlert("LỖI KẾT NỐI", "Chưa kết nối được dữ liệu. Vui lòng kiểm tra mạng.", "❌");
      return;
    }
    const oldText = btn ? btn.innerHTML : "🔄 LÀM MỚI";
    if (btn) { btn.innerHTML = "⏳ ĐANG TẢI..."; btn.disabled = true; }
    try {
      // Chặn treo: mạng chậm/không phản hồi thì báo lỗi sau 10 giây thay vì quay mãi
      const withTimeout = (p, ms) => Promise.race([
        p,
        new Promise((_, reject) => setTimeout(() => reject(new Error("Quá 10 giây không phản hồi. Kiểm tra mạng rồi thử lại.")), ms))
      ]);
      const results = await withTimeout(Promise.all([
        window.db.ref("tracking").once("value"),
        window.db.ref("grade_logs").limitToLast(50).once("value"),
        window.db.ref("inbox").once("value"),
      ]), 10000);
      if (typeof window.renderTrackingTable === "function") window.renderTrackingTable(results[0]);
      // loadTracking gắn/cập nhật các vùng lịch sử và SOS bằng listener hiện có.
      if (typeof window.loadTracking === "function") window.loadTracking();
      if (typeof window.showToast === "function") window.showToast("✅ Đã tải dữ liệu mới nhất");
    } catch (error) {
      console.error("[refreshTracking]", error);
      const raw = String((error && error.message) || "");
      const friendly = raw.indexOf("permission_denied") !== -1
        ? "Tài khoản đang đăng nhập không có quyền xem mục Theo dõi (chỉ Admin / Quản lý / Giáo viên).\\n\\nNếu bạn là Admin: hãy đăng xuất, đăng nhập lại rồi thử lại nhé."
        : (raw || "Không thể tải dữ liệu.");
      if (typeof window.showCustomAlert === "function") window.showCustomAlert("LÀM MỚI THẤT BẠI", friendly, "❌");
    } finally {
      if (btn) { btn.innerHTML = oldText; btn.disabled = false; }
    }
  };

  // Khi quay lại ứng dụng hoặc mạng vừa kết nối lại, cập nhật tab đang mở.
  document.addEventListener("visibilitychange", function () {
    if (!document.hidden && activeTab) runTabLoaders(activeTab);
  });
  window.addEventListener("online", function () {
    if (activeTab) runTabLoaders(activeTab);
    if (typeof window.showToast === "function") window.showToast("✅ Đã kết nối lại — dữ liệu đang cập nhật");
  });
  window.addEventListener("offline", function () {
    if (typeof window.showToast === "function") window.showToast("⚠️ Mất kết nối — dữ liệu sẽ cập nhật khi có mạng");
  });
})();

// ==========================================================================
// PHẦN NÂNG CẤP CUỐI: SIẾT CHẶT MENU – GIAO DIỆN THEO THIẾT BỊ –
// TRẠNG THÁI "ĐANG NHẬP" – CHAT RIÊNG PHẢI KẾT BẠN
// (đặt ở cuối file để ghi đè mọi bản cũ)
// ==========================================================================
(() => {
  "use strict";

  // ---------- 1. NHẬN DIỆN THIẾT BỊ ----------
  const DEVICE_SUFFIX = { phone: "", tablet: " trên máy tính bảng", pc: " trên máy tính" };

  window.getDeviceKind = function () {
    const ua = navigator.userAgent || "";
    const touch = (navigator.maxTouchPoints || 0) > 0 || "ontouchstart" in window;
    const isIPad = /iPad/i.test(ua) || (/Macintosh/i.test(ua) && touch);
    const isPhoneUA = /iPhone|iPod|Windows Phone|BlackBerry|Android.*Mobile|Mobile.*Firefox/i.test(ua);
    if (isPhoneUA && !isIPad) return "phone";
    if (isIPad || (/Android|Tablet|Silk|PlayBook|KFAPWI/i.test(ua) && touch)) return "tablet";
    // Phân loại theo cạnh ngắn của màn hình (khớp cả điện thoại xoay ngang,
    // cửa sổ máy tính thu hẹp) để bố cục [data-device] luôn đúng.
    const shortSide = Math.min(window.innerWidth || 0, window.innerHeight || 0);
    if (shortSide > 0 && shortSide < 600) return "phone";
    if (shortSide > 0 && shortSide < 1024) return "tablet";
    return "pc";
  };

  const applyDeviceAttr = () => {
    try { document.documentElement.setAttribute("data-device", window.getDeviceKind()); } catch (e) {}
  };
  applyDeviceAttr();
  window.addEventListener("resize", applyDeviceAttr);
  window.addEventListener("orientationchange", applyDeviceAttr);

  // ---------- 2. MENU 3 GẠCH: ẤN TỚI ĐÂU MỞ TỚI ĐÓ ----------
  const getBackdrop = () => {
    let b = document.getElementById("sidebar-backdrop");
    if (!b) {
      b = document.createElement("div");
      b.id = "sidebar-backdrop";
      document.body.appendChild(b);
      b.addEventListener("click", () => window.toggleSidebar(false));
    }
    return b;
  };

  window.toggleSidebar = function (show) {
    const s = document.getElementById("sidebar");
    if (!s) return;
    const open = !!show;
    s.classList[open ? "add" : "remove"]("open");
    s.setAttribute("aria-hidden", open ? "false" : "true");
    // Khung .sidebar-host (overflow:hidden) chứa menu: khi đóng thì visibility:hidden
    // để menu không bao giờ lòi ra / không nới layout viewport mobile.
    const host = document.getElementById("sidebar-host");
    if (host) {
      host.classList[open ? "add" : "remove"]("open");
      host.setAttribute("aria-hidden", open ? "false" : "true");
    }
    getBackdrop().classList[open ? "add" : "remove"]("show");
    document.body.classList[open ? "add" : "remove"]("sidebar-open");
    const trig = document.getElementById("menu-trigger") || document.querySelector(".menu-trigger");
    if (trig) trig.setAttribute("aria-expanded", open ? "true" : "false");
    if (open) {
      const dot = document.getElementById("main-noti-dot");
      if (dot) dot.classList.add("hidden");
      const first = s.querySelector(".nav-btn:not(.hidden)");
      if (first) setTimeout(() => { try { first.focus({ preventScroll: true }); } catch (e) {} }, 180);
    }
  };

  // Đóng menu bằng ESC
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && document.body.classList.contains("sidebar-open")) window.toggleSidebar(false);
  });

  // Không cho trang trượt ngang (nguyên nhân menu "tự hiện" khi vuốt)
  const killHorizontalScroll = () => { if (window.scrollX !== 0) window.scrollTo(0, window.scrollY); };
  window.addEventListener("scroll", killHorizontalScroll, { passive: true });
  window.addEventListener("touchend", killHorizontalScroll, { passive: true });

  // Chọn chức năng nào -> mở đúng chức năng đó, đóng menu, tô sáng mục đang xem
  const baseSwitchTab = window.switchTab;
  window.switchTab = function (id) {
    if (typeof baseSwitchTab === "function") baseSwitchTab(id);
    window.toggleSidebar(false);
    document.querySelectorAll("#sidebar .nav-btn").forEach((b) => {
      b.classList[b.id === "nav-" + id ? "add" : "remove"]("active");
    });
    const area = document.querySelector(".content-area");
    if (area) area.scrollTop = 0;
  };

  // Bấm vào bất kỳ nav-btn nào cũng phải phản hồi (kể cả nút chưa gán onclick)
  document.addEventListener("click", (e) => {
    const btn = e.target && e.target.closest ? e.target.closest("#sidebar .nav-btn") : null;
    if (!btn) return;
    if (!btn.getAttribute("onclick")) {
      const id = (btn.id || "").replace(/^nav-/, "");
      if (id && document.getElementById("tab-" + id)) window.switchTab(id);
      else window.toggleSidebar(false);
    }
  });

  // ---------- 3. TRẠNG THÁI "ĐANG NHẬP" (kèm loại thiết bị) ----------
  const normalizeTyping = (v) => (typeof v === "string" ? { name: v, device: "phone" } : (v || {}));

  window.formatTypingList = function (list) {
    const items = list.map((raw) => {
      const t = normalizeTyping(raw);
      const suffix = DEVICE_SUFFIX[t.device] !== undefined ? DEVICE_SUFFIX[t.device] : "";
      return (t.name || "Ai đó") + " đang nhập" + suffix;
    });
    if (!items.length) return "";
    if (items.length > 3) return items.slice(0, 3).join(" • ") + " và " + (items.length - 3) + " người khác đang nhập...";
    return items.join(" • ") + "...";
  };

  const bindTyping = (path, elId) => {
    const el = document.getElementById(elId);
    if (!el || !window.db || !window.session) return null;
    const ref = window.db.ref(path);
    ref.on("value", (snap) => {
      const list = [];
      snap.forEach((c) => { if (c.key !== window.session.id) list.push(c.val()); });
      if (list.length) { el.innerText = window.formatTypingList(list); el.classList.remove("hidden"); }
      else { el.innerText = ""; el.classList.add("hidden"); }
    });
    return ref;
  };

  window.onChatInput = function (type) {
    if (!window.session || !window.db) return;
    let path;
    if (type === "global") {
      path = `typing/global_${window.currentVillage}/global/${window.session.id}`;
    } else {
      const cId = window.currentPrivateConvo;
      if (!cId) return;
      path = `typing/${type}/${cId}/${window.session.id}`;
    }
    const ref = window.db.ref(path);
    ref.set({ name: window.session.name, device: window.getDeviceKind(), time: Date.now() });
    ref.onDisconnect().remove();
    clearTimeout(window.typingTimeout);
    window.typingTimeout = setTimeout(() => ref.remove(), 2500);
  };

  // Chat chung: gắn lại listener "đang nhập" để hiển thị đúng tên + thiết bị
  const baseLoadGlobalChat = window.loadGlobalChat;
  window.loadGlobalChat = function () {
    if (typeof baseLoadGlobalChat === "function") baseLoadGlobalChat();
    if (window.typingRef) { try { window.typingRef.off(); } catch (e) {} }
    window.typingRef = bindTyping(`typing/global_${window.currentVillage}/global`, "global-typing-indicator");
  };

  // ---------- 4. CHAT RIÊNG: SIẾT CHẶT THEO ID & KẾT BẠN ----------
  window.refreshPrivateGateUI = async function (targetId) {
    const notice = document.getElementById("stranger-message-notice");
    const input = document.getElementById("private-chat-input");
    if (!targetId || !window.db || !window.session || window.isSpying) return;
    if (typeof window.canSendPrivateMessage !== "function") return;
    let state, status = null;
    try {
      state = await window.canSendPrivateMessage(targetId);
      status = (await window.db.ref(`friends/${window.session.id}/${targetId}`).once("value")).val();
    } catch (e) { return; }

    if (notice) {
      if (state.friends) { notice.classList.add("hidden"); notice.innerHTML = ""; }
      else {
        const safeId = String(targetId).replace(/'/g, "\\'");
        const action = status === "pending"
          ? '<span style="font-weight:bold;">⏳ Đã gửi lời mời kết bạn — chờ đồng ý</span>'
          : status === "requested"
            ? `<button class="btn-royal" style="padding:8px 14px;font-size:12px;background:#4CAF50;width:auto;" onclick="window.acceptFriend('${safeId}')">✅ CHẤP NHẬN KẾT BẠN</button>`
            : `<button class="btn-royal" style="padding:8px 14px;font-size:12px;background:#1877F2;width:auto;" onclick="window.sendFriendRequest('${safeId}')">➕ KẾT BẠN</button>`;
        notice.innerHTML =
          '<div style="display:flex;flex-direction:column;gap:8px;align-items:flex-start;text-align:left;">' +
          "<span>" + (state.allowed
            ? "Chưa kết bạn: bạn chỉ được gửi <b>1 tin nhắn mở đầu</b> để xin kết bạn, không thể spam."
            : "Bạn đã dùng hết 1 tin mở đầu. Hãy chờ người này <b>kết bạn</b> hoặc trả lời.") + "</span>" +
          action + "</div>";
        notice.classList.remove("hidden");
      }
    }
    if (input) {
      input.disabled = !state.allowed;
      input.placeholder = state.allowed
        ? (state.friends ? "Gửi tin nhắn..." : "Gửi 1 tin mở đầu xin kết bạn...")
        : "Chờ đối phương kết bạn / phản hồi...";
    }
  };

  // Mọi nơi gọi updateStrangerNotice đều dùng bản siết chặt này
  window.updateStrangerNotice = (targetId) => window.refreshPrivateGateUI(targetId);

  const baseStartPrivate = window.checkAndStartPrivateChat;
  window.checkAndStartPrivateChat = function (targetId, targetName, allowPrivate) {
    const r = typeof baseStartPrivate === "function" ? baseStartPrivate(targetId, targetName, allowPrivate) : undefined;
    setTimeout(() => {
      if (window.privateTypingRef) { try { window.privateTypingRef.off(); } catch (e) {} }
      window.privateTypingRef = window.currentPrivateConvo
        ? bindTyping(`typing/private/${window.currentPrivateConvo}`, "private-typing-indicator")
        : null;
      window.refreshPrivateGateUI(targetId);
    }, 80);
    return r;
  };

  const baseClosePrivate = window.closePrivateChat;
  window.closePrivateChat = function () {
    if (window.privateTypingRef) { try { window.privateTypingRef.off(); } catch (e) {} }
    window.privateTypingRef = null;
    const ind = document.getElementById("private-typing-indicator");
    if (ind) { ind.innerText = ""; ind.classList.add("hidden"); }
    const input = document.getElementById("private-chat-input");
    if (input) { input.disabled = false; input.placeholder = "Gửi tin nhắn..."; }
    if (typeof baseClosePrivate === "function") baseClosePrivate();
  };

  // Kết bạn / chấp nhận xong thì mở khoá khung chat ngay
  ["sendFriendRequest", "acceptFriend", "unfriendUser"].forEach((fn) => {
    const original = window[fn];
    if (typeof original !== "function") return;
    window[fn] = function (uid) {
      const out = original.apply(this, arguments);
      setTimeout(() => {
        if (window.currentPrivateTarget) window.refreshPrivateGateUI(window.currentPrivateTarget);
      }, 900);
      return out;
    };
  });

  // Dọn trạng thái "đang nhập" khi rời trang
  window.addEventListener("beforeunload", () => {
    if (!window.db || !window.session) return;
    try {
      window.db.ref(`typing/global_${window.currentVillage}/global/${window.session.id}`).remove();
      if (window.currentPrivateConvo) window.db.ref(`typing/private/${window.currentPrivateConvo}/${window.session.id}`).remove();
    } catch (e) {}
  });
})();

// ==========================================
// PHẦN 12: TRẠNG THÁI "ĐANG NHẬP" THỜI GIAN THỰC (realtime presence)
// Kênh nhận trạng thái: Firebase Realtime Database (WebSocket) — đẩy tức thì,
// tự dọn khi ngắt kết nối (onDisconnect), khi ẩn tab, rời trang hoặc quá hạn.
// ==========================================
(function () {
  "use strict";

  var SUFFIX = { phone: "", tablet: " trên máy tính bảng", pc: " trên máy tính" };
  var TTL = 8000;          // trạng thái quá hạn thì tự biến mất
  var IDLE_STOP = 3000;    // ngừng gõ 3s -> xoá trạng thái
  var HEARTBEAT = 2000;    // nhịp làm mới khi vẫn đang gõ

  var RT = (window.RTTyping = {
    binds: {},        // elId -> { ref, path, handler, ticker, data }
    mine: {},         // path -> { ref, stopTimer, beat }
    connected: false
  });

  function deviceKind() {
    return typeof window.getDeviceKind === "function" ? window.getDeviceKind() : "phone";
  }
  function stamp() {
    return (window.firebase && firebase.database && firebase.database.ServerValue)
      ? firebase.database.ServerValue.TIMESTAMP : Date.now();
  }
  function serverNow() {
    return Date.now() + (window.serverOffset || 0);
  }
  function normalize(v) {
    return typeof v === "string" ? { name: v, device: "phone", time: serverNow() } : (v || {});
  }

  window.formatTypingList = function (list) {
    var items = list.map(function (raw) {
      var t = normalize(raw);
      var sfx = SUFFIX[t.device] !== undefined ? SUFFIX[t.device] : "";
      return (t.name || "Ai đó") + " đang nhập" + sfx;
    });
    if (!items.length) return "";
    if (items.length > 3) return items.slice(0, 3).join(" • ") + " và " + (items.length - 3) + " người khác đang nhập...";
    return items.join(" • ") + "...";
  };

  function paint(elId) {
    var b = RT.binds[elId];
    var el = document.getElementById(elId);
    if (!b || !el) return;
    var now = serverNow();
    var live = [];
    Object.keys(b.data).forEach(function (uid) {
      var t = normalize(b.data[uid]);
      var ts = typeof t.time === "number" ? t.time : now;
      if (now - ts <= TTL) live.push(t);
    });
    if (live.length) { el.innerText = window.formatTypingList(live); el.classList.remove("hidden"); }
    else { el.innerText = ""; el.classList.add("hidden"); }
  }

  // Lắng nghe theo sự kiện con (đẩy tức thì qua WebSocket, không polling)
  RT.bind = function (path, elId) {
    RT.unbind(elId);
    var el = document.getElementById(elId);
    if (!el || !window.db || !window.session) return null;
    var ref = window.db.ref(path);
    var b = { ref: ref, path: path, data: {}, ticker: null };
    RT.binds[elId] = b;

    var upsert = function (snap) {
      if (snap.key === window.session.id) return;   // không hiện chính mình
      b.data[snap.key] = snap.val();
      paint(elId);
    };
    var drop = function (snap) { delete b.data[snap.key]; paint(elId); };

    ref.on("child_added", upsert);
    ref.on("child_changed", upsert);
    ref.on("child_removed", drop);
    b.ticker = setInterval(function () { paint(elId); }, 1000); // loại bỏ trạng thái quá hạn
    return ref;
  };

  RT.unbind = function (elId) {
    var b = RT.binds[elId];
    if (!b) return;
    try { b.ref.off(); } catch (e) {}
    clearInterval(b.ticker);
    delete RT.binds[elId];
    var el = document.getElementById(elId);
    if (el) { el.innerText = ""; el.classList.add("hidden"); }
  };

  function pathFor(type) {
    if (!window.session) return null;
    if (type === "global") return "typing/global_" + window.currentVillage + "/global/" + window.session.id;
    var cId = window.currentPrivateConvo;
    if (!cId) return null;
    return "typing/" + type + "/" + cId + "/" + window.session.id;
  }

  RT.start = function (type) {
    if (!window.db || !window.session) return;
    var path = pathFor(type);
    if (!path) return;
    var m = RT.mine[path];
    if (!m) {
      m = RT.mine[path] = { ref: window.db.ref(path), stopTimer: null, beat: null };
      m.ref.onDisconnect().remove();   // mất mạng/đóng app -> server tự dọn
    }
    var write = function () {
      m.ref.set({ name: window.session.name, device: deviceKind(), time: stamp() });
    };
    write();
    if (!m.beat) m.beat = setInterval(write, HEARTBEAT);
    clearTimeout(m.stopTimer);
    m.stopTimer = setTimeout(function () { RT.stop(type); }, IDLE_STOP);
  };

  RT.stop = function (type) {
    var path = pathFor(type);
    if (!path) return;
    RT.clearPath(path);
  };

  RT.clearPath = function (path) {
    var m = RT.mine[path];
    if (m) {
      clearTimeout(m.stopTimer); clearInterval(m.beat);
      try { m.ref.onDisconnect().cancel(); } catch (e) {}
      try { m.ref.remove(); } catch (e) {}
      delete RT.mine[path];
    } else if (window.db) {
      try { window.db.ref(path).remove(); } catch (e) {}
    }
  };

  RT.stopAll = function () { Object.keys(RT.mine).forEach(RT.clearPath); };

  // Gõ chữ -> phát trạng thái ngay
  window.onChatInput = function (type) { RT.start(type); };

  // Gửi xong -> tắt trạng thái ngay
  ["sendGlobalChat", "sendPrivateChat"].forEach(function (fn) {
    var base = window[fn];
    if (typeof base !== "function") return;
    var type = fn === "sendGlobalChat" ? "global" : "private";
    window[fn] = function () { var out = base.apply(this, arguments); RT.stop(type); return out; };
  });

  // Chat chung
  var baseGlobal = window.loadGlobalChat;
  window.loadGlobalChat = function () {
    if (typeof baseGlobal === "function") baseGlobal();
    if (window.typingRef) { try { window.typingRef.off(); } catch (e) {} window.typingRef = null; }
    window.typingRef = RT.bind("typing/global_" + window.currentVillage + "/global", "global-typing-indicator");
  };

  // Chat riêng
  var baseOpenPrivate = window.checkAndStartPrivateChat;
  window.checkAndStartPrivateChat = function () {
    var r = typeof baseOpenPrivate === "function" ? baseOpenPrivate.apply(this, arguments) : undefined;
    setTimeout(function () {
      if (window.currentPrivateConvo) {
        if (window.privateTypingRef && window.privateTypingRef.off) { try { window.privateTypingRef.off(); } catch (e) {} }
        window.privateTypingRef = RT.bind("typing/private/" + window.currentPrivateConvo, "private-typing-indicator");
      }
    }, 80);
    return r;
  };
  var baseClosePrivate = window.closePrivateChat;
  window.closePrivateChat = function () {
    RT.stop("private");
    RT.unbind("private-typing-indicator");
    window.privateTypingRef = null;
    if (typeof baseClosePrivate === "function") baseClosePrivate.apply(this, arguments);
  };

  // Đồng bộ lệch giờ máy - server & tái lập onDisconnect sau khi kết nối lại
  function watchConnection() {
    if (!window.db || RT._watching) return;
    RT._watching = true;
    try {
      window.db.ref(".info/serverTimeOffset").on("value", function (s) { window.serverOffset = s.val() || 0; });
      window.db.ref(".info/connected").on("value", function (s) {
        RT.connected = !!s.val();
        if (!RT.connected) return;
        Object.keys(RT.mine).forEach(function (p) {
          try { RT.mine[p].ref.onDisconnect().remove(); } catch (e) {}
        });
      });
    } catch (e) { RT._watching = false; }
  }
  var waitDb = setInterval(function () {
    if (window.db) { clearInterval(waitDb); watchConnection(); }
  }, 400);

  // Dọn trạng thái khi ẩn tab / rời trang / mất focus ô nhập
  document.addEventListener("visibilitychange", function () { if (document.hidden) RT.stopAll(); });
  window.addEventListener("pagehide", RT.stopAll);
  window.addEventListener("beforeunload", RT.stopAll);
  document.addEventListener("blur", function (e) {
    var t = e.target;
    if (t && t.id === "global-chat-input") RT.stop("global");
    if (t && t.id === "private-chat-input") RT.stop("private");
  }, true);
})();


// ==========================================
// PHẦN BÀN PHÍM THÔNG MINH (KEYBOARD-AWARE CHAT)
// Khung chat nổi lên trên bàn phím, không đóng bàn phím khi gửi
// ==========================================
(() => {
  const CHAT_INPUT_IDS = ['global-chat-input', 'private-chat-input'];
  const isChatInput = (el) => !!(el && el.id && CHAT_INPUT_IDS.indexOf(el.id) !== -1);

  // Giữ bàn phím: focus lại input ngay lập tức
  window.__keepKeyboard = (input) => {
    if (!input) return;
    try {
      input.focus({ preventScroll: true });
      const len = input.value ? input.value.length : 0;
      if (input.setSelectionRange) input.setSelectionRange(len, len);
    } catch (e) {}
  };

  const scrollChatToBottom = () => {
    ['global-chat-box', 'private-chat-box'].forEach((id) => {
      const box = document.getElementById(id);
      if (box && box.offsetParent !== null) box.scrollTop = box.scrollHeight;
    });
  };

  // Đo chiều cao bàn phím bằng visualViewport
  const vv = window.visualViewport;
  const applyKeyboard = () => {
    let kb = 0;
    if (vv) kb = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
    if (kb < 80) kb = 0; // bỏ qua thanh công cụ nhỏ
    document.documentElement.style.setProperty('--kb', kb + 'px');
    const active = document.activeElement;
    document.body.classList.toggle('kb-visible', kb > 0);
    if (kb > 0 && isChatInput(active)) {
      document.body.classList.add('kb-open');
      document.body.classList.remove('kb-open-ai');
      requestAnimationFrame(scrollChatToBottom);
    } else {
      document.body.classList.remove('kb-open');
      document.body.classList.remove('kb-open-ai');
    }
  };
  if (vv) {
    vv.addEventListener('resize', applyKeyboard);
    vv.addEventListener('scroll', applyKeyboard);
  }
  window.addEventListener('orientationchange', () => setTimeout(applyKeyboard, 300));

  document.addEventListener('focusin', (e) => {
    if (!isChatInput(e.target)) return;
    setTimeout(applyKeyboard, 60);
    setTimeout(applyKeyboard, 350);
    setTimeout(scrollChatToBottom, 400);
  });

  document.addEventListener('focusout', (e) => {
    if (!isChatInput(e.target)) return;
    setTimeout(() => {
      if (!isChatInput(document.activeElement)) {
        document.body.classList.remove('kb-open');
        document.body.classList.remove('kb-open-ai');
        document.documentElement.style.setProperty('--kb', '0px');
      }
    }, 120);
  });

  // Bấm nút gửi / ảnh: chặn mất focus => bàn phím không tắt
  document.addEventListener('pointerdown', (e) => {
    const btn = e.target && e.target.closest ? e.target.closest('button') : null;
    if (!btn) return;
    const zone = btn.closest('#chat-global-zone, #private-chat-area, #tab-ai');
    if (!zone) return;
    if (!isChatInput(document.activeElement)) return;
    e.preventDefault(); // giữ focus trên ô nhập
  }, true);

  // Sau khi gửi bằng nút hoặc Enter -> giữ bàn phím
  const wrapSend = (name, inputId) => {
    const original = window[name];
    if (typeof original !== 'function') return;
    window[name] = function (...args) {
      const input = document.getElementById(inputId);
      const result = original.apply(this, args);
      const keep = () => { window.__keepKeyboard(input); scrollChatToBottom(); };
      if (result && typeof result.then === 'function') result.then(keep, keep);
      else { keep(); setTimeout(keep, 50); }
      return result;
    };
  };
  wrapSend('sendGlobalChat', 'global-chat-input');
  wrapSend('sendPrivateChat', 'private-chat-input');
})();


// =========================================================
(function () {
  let checkedFor = null;

  window.runStartupHealthCheck = async function (opts) {
    const silent = !!(opts && opts.silent);
    if (!window.db || !window.session || !window.session.id) return null;

    const problems = [];

    // 1) Cổng ảnh an toàn (Cloudflare Workers)
    if (!(await window.getImageGatewayUrl())) {
      problems.push({
        code: 'image_gateway',
        title: 'Chưa cấu hình cổng ảnh an toàn',
        detail: 'Gửi ảnh chat / đổi ảnh đại diện sẽ KHÔNG hoạt động. Deploy gateway/worker.js rồi vào Firebase → Realtime Database → config → thêm image_gateway_url = link Worker (xem gateway/README.md).'
      });
    }

    // 2) Tài khoản quản trị
    try {
      const rs = await window.db.ref('users/admin/role').once('value');
      const role = rs && rs.val();
      if (role !== 'admin') {
        problems.push({
          code: 'admin_role',
          title: 'users/admin/role chưa đúng',
          detail: 'Đang là "' + (role == null ? 'trống' : String(role)) + '" thay vì "admin". Toàn bộ quyền quản trị (xoá thông báo, quản lý tài khoản, xem nhật ký AI) sẽ bị từ chối ở phía máy chủ. Vào Firebase Console → users/admin → đặt role = "admin".'
        });
      }
    } catch (e) {
      // Học sinh thường không có quyền đọc nhánh này -> không coi là lỗi
      if (window.isAdminLevel && window.isAdminLevel()) {
        problems.push({
          code: 'admin_role_denied',
          title: 'Không đọc được users/admin/role',
          detail: 'Tài khoản đang đăng nhập chưa được máy chủ nhận là quản trị. Kiểm tra uid_map và rule trong database.rules.json. (' + (e && e.message ? e.message : 'permission denied') + ')'
        });
      }
    }

    if (!problems.length) {
      console.info('[Kiểm tra khởi chạy] ✅ Cấu hình hợp lệ.');
      return [];
    }

    problems.forEach(p => console.warn('[Kiểm tra khởi chạy] ⚠️ ' + p.title + ' — ' + p.detail));

    if (!silent) {
      const isManager = !!(window.isAdminLevel && window.isAdminLevel());
      if (isManager && typeof window.showCustomAlert === 'function') {
        const body = problems.map((p, i) => (i + 1) + '. ' + p.title + '\n   → ' + p.detail).join('\n\n');
        window.showCustomAlert('CẤU HÌNH CHƯA HOÀN TẤT', body, '⚠️');
      } else if (typeof window.showToast === 'function' && problems.some(p => p.code === 'image_gateway')) {
        window.showToast('⚠️ Một số tính năng tạm chưa khả dụng — báo quản trị viên nhé!');
      }
    }
    return problems;
  };

  // Tự chạy sau khi vào app, và chạy lại nếu đăng nhập bằng tài khoản khác
  setInterval(() => {
    const uid = window.session && window.session.id;
    if (!uid || uid === checkedFor) return;
    checkedFor = uid;
    setTimeout(() => { window.runStartupHealthCheck().catch(() => {}); }, 1500);
  }, 800);
})();

// =========================================================
// TAB AI: NHÚNG WEBCHAT CỦA BOTPRESS (VDK EDGE RUNTIME)
// botId là thông tin CÔNG KHAI của kênh chat.
// KHÔNG đặt token quản trị (bp_pat...) hay khoá bí mật trong file này.
// =========================================================
window.VDK_EDGE = {
    baseUrl: 'https://vdk-viber-runtime-prod.bot.botpress.host',
    botId: '3a4d5a50-4be6-4959-856d-3612e793b9ba',
    mounted: false
};

window.__loadBotpress = async () => {
    const area = document.getElementById('ai-embed-area');
    const sub = document.getElementById('ai-head-sub');
    if (!area) return;
    if (window.VDK_EDGE.mounted) {
        // Đã nhúng rồi: mỗi lần mở tab chỉ cần làm mới dữ liệu gửi cho bot
        if (window.pushAiContext) window.pushAiContext();
        return;
    }

    const mount = (webchat) => {
        if (window.VDK_EDGE.mounted || !window.VdkEdgeWebchat) return;
        try {
            if (window.__vdkPrepareAiStorage) window.__vdkPrepareAiStorage();
            window.VdkEdgeWebchat.mount({
                ...(webchat || {}),
                mode: 'embed',                      // 'embed' = nhúng gọn trong tab; đổi 'bubble' nếu muốn bong bóng nổi
                target: '#ai-embed-area',
                baseUrl: window.VDK_EDGE.baseUrl,
                botId: window.VDK_EDGE.botId
            });
            window.VDK_EDGE.mounted = true;
            if (sub) sub.innerText = 'Trực tuyến';
            // Gửi ngữ cảnh lớp học cho bot + bắt đầu giám sát tin nhắn
            if (window.pushAiContext) window.pushAiContext();
            if (window.startAiMonitor) setTimeout(window.startAiMonitor, 500);
        } catch (e) {
            console.warn('[vdk-webchat]', e);
            if (sub) sub.innerText = 'Lỗi khởi tạo';
        }
    };

    try {
        const res = await fetch(window.VDK_EDGE.baseUrl + '/edge/bots/' + window.VDK_EDGE.botId + '/config');
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const data = await res.json();
        const webchat = data && data.webchat;

        if (window.VdkEdgeWebchat) return mount(webchat);
        if (sub) sub.innerText = 'Đang kết nối...';

        if (!document.getElementById('vdk-edge-css')) {
            const link = document.createElement('link');
            link.id = 'vdk-edge-css';
            link.rel = 'stylesheet';
            link.href = window.VDK_EDGE.baseUrl + '/edge/webchat.css';
            document.head.appendChild(link);
        }

        const existing = document.getElementById('vdk-edge-js');
        if (existing) {
            existing.addEventListener('load', () => mount(webchat), { once: true });
            return;
        }
        const s = document.createElement('script');
        s.id = 'vdk-edge-js';
        s.src = window.VDK_EDGE.baseUrl + '/edge/webchat.js';
        s.onload = () => mount(webchat);
        s.onerror = () => {
            if (sub) sub.innerText = 'Mất kết nối';
            area.innerHTML = '<div class="ai-note">Không tải được trợ lý AI. Kiểm tra kết nối mạng rồi thử lại.<br><button class="btn-royal" style="width:auto;padding:8px 16px;margin-top:8px;font-size:12px;" onclick="window.__retryBotpress()">THỬ LẠI</button></div>';
        };
        document.head.appendChild(s);
    } catch (e) {
        console.warn('[vdk-webchat]', e);
        if (sub) sub.innerText = 'Chưa kết nối được';
        if (!area.__noted) {
            area.__noted = true;
            area.innerHTML = '<div class="ai-note">Không tải được cấu hình trợ lý AI.<br>Kiểm tra kết nối mạng rồi thử lại.<br><button class="btn-royal" style="width:auto;padding:8px 16px;margin-top:8px;font-size:12px;" onclick="window.__retryBotpress()">THỬ LẠI</button></div>';
        }
    }
};

(() => {
    const prev = window.switchTab;
    window.switchTab = function (id) {
        const out = typeof prev === 'function' ? prev.apply(this, arguments) : undefined;
        if (id === 'ai') setTimeout(() => window.__loadBotpress(), 60);
        return out;
    };
})();

// =========================================================
// AI NÂNG CAO: TRUYỀN NGỮ CẢNH + GIÁM SÁT + NHẬT KÝ HỎI ĐÁP
//  - Đẩy tên học sinh / điểm danh / thông báo vào bot qua setUserData
//  - Ghi lại câu hỏi học sinh gửi cho AI (ai_logs) để admin xem
//  - Cảnh báo vào Hòm thư yêu cầu khi HS chửi bậy / nhập số điện thoại
// =========================================================
(function () {
    'use strict';

    const MAX = { students: 4000, attendance: 2000, announcements: 2000, msg: 2000 };
    const ALERT_COOLDOWN_MS = 10 * 60 * 1000;

    const clip = (s, n) => String(s == null ? '' : s).slice(0, n);
    const esc = (s) => (window.escapeHTML ? window.escapeHTML(s) : String(s == null ? '' : s));

    const STATUS_LABELS = {
        co_mat: 'có mặt', vang: 'vắng', nghi_co_phep: 'nghỉ có phép',
        nghi_khong_phep: 'nghỉ không phép', di_tre: 'đi trễ', tre: 'đi trễ'
    };
    const statusLabel = (st) => STATUS_LABELS[st] || String(st || '?');

    const fmtDay = (ts) => {
        if (!ts) return '';
        const d = new Date(ts);
        const p = (n) => (n < 10 ? '0' + n : n);
        return p(d.getDate()) + '/' + p(d.getMonth() + 1);
    };

    // ---------- 1. DỮ LIỆU NGỮ CẢNH GỬI CHO BOT ----------
    // Bot chỉ biết những gì được gửi ở đây + câu hỏi người dùng gõ.
    window.buildAiUserData = async () => {
        const s = window.session;
        if (!s || !window.db) return null;
        const role = s.role;
        const isStaffCtx = role === 'admin' || role === 'ql' || role === 'gv';
        const data = { userName: s.name || s.id, userRole: role };

        // Danh sách người dùng (ưu tiên bản đã tải sẵn trong bộ nhớ)
        const users = {};
        try {
            const snap = (window.allUsersMap && Object.keys(window.allUsersMap).length)
                ? null : await window.db.ref('users').once('value');
            Object.assign(users, snap ? (snap.val() || {}) : window.allUsersMap);
        } catch (e) { console.warn('[ai ctx] users', e); }
        const nameOf = (id) => (users[id] && users[id].name) || String(id || '').toUpperCase();

        // 1a. Tên học sinh (kèm ID để bot tra cứu được)
        try {
            const students = [], teachers = [];
            Object.keys(users).forEach((id) => {
                const u = users[id] || {};
                if (u.role === 'hs' || u.role === 'cuu_hs') students.push(nameOf(id) + ' (' + id + ')');
                else if (u.role === 'gv') teachers.push(nameOf(id) + ' (' + id + ')');
            });
            data.students = clip(students.join(', '), MAX.students);
            if (isStaffCtx) data.teachers = clip(teachers.join(', '), 1200);
        } catch (e) { console.warn('[ai ctx] students', e); }

        // 1b. Điểm danh: 3 tuần gần nhất
        //     - Giáo viên/admin: đầy đủ ai vắng
        //     - Học sinh: chỉ trạng thái của chính mình (không lộ dữ liệu bạn khác)
        try {
            const weeksSnap = await window.db.ref('attendance_weeks').once('value');
            const weeks = weeksSnap.val() || {};
            const latest = Object.keys(weeks)
                .map((id) => ({ id, ...(weeks[id] || {}) }))
                .sort((a, b) => (b.time || 0) - (a.time || 0))
                .slice(0, 3);
            const parts = [];
            for (const w of latest) {
                const dSnap = await window.db.ref('attendance_data/' + w.id).once('value');
                const d = dSnap.val() || {};
                const ids = Object.keys(d);
                if (!ids.length) continue;
                const title = 'Tuần ' + (w.name || w.id) + (w.date ? ' (' + w.date + ')' : '') + ': ';
                if (isStaffCtx) {
                    const present = ids.filter((k) => d[k] === 'co_mat').length;
                    const absent = ids.filter((k) => d[k] !== 'co_mat')
                        .map((k) => nameOf(k) + ' ' + statusLabel(d[k]));
                    parts.push(title + present + '/' + ids.length + ' có mặt'
                        + (absent.length ? '; vắng: ' + absent.slice(0, 40).join(', ') : ''));
                } else {
                    parts.push(title + 'em ' + (d[s.id] ? statusLabel(d[s.id]) : 'chưa điểm danh'));
                }
            }
            data.attendance = clip(parts.join('\n'), MAX.attendance);
        } catch (e) { console.warn('[ai ctx] attendance', e); }

        // 1c. Thông báo mới nhất (học sinh chỉ nhận thông báo dành cho "all" hoặc "hs")
        try {
            const annSnap = await window.db.ref('announcements').limitToLast(8).once('value');
            const list = [];
            annSnap.forEach((c) => {
                const a = c.val() || {};
                if (!a.content) return;
                if (!isStaffCtx && a.target && a.target !== 'all' && a.target !== 'hs') return;
                list.push('[' + fmtDay(a.timestamp) + (a.target && a.target !== 'all' ? ' · ' + a.target : '') + '] '
                    + clip(String(a.content).replace(/\s+/g, ' '), 140));
            });
            data.announcements = clip(list.reverse().join('\n'), MAX.announcements);
        } catch (e) { console.warn('[ai ctx] announcements', e); }

        return data;
    };

    window.pushAiContext = async () => {
        if (!window.VdkEdgeWebchat || typeof window.VdkEdgeWebchat.setUserData !== 'function') return;
        try {
            const data = await window.buildAiUserData();
            if (!data) return;
            window.VdkEdgeWebchat.setUserData(data);
            console.log('[ai ctx] đã gửi ngữ cảnh lớp học cho bot');
        } catch (e) { console.warn('[ai ctx] setUserData', e); }
    };

    // ---------- 2. GIÁM SÁT TIN NHẮN TRONG KHUNG CHAT AI ----------
    const monitor = window.__aiMonitor = { started: false, box: null, tries: 0, seen: new WeakSet() };

    // Danh sách từ chửi bậy (có dấu + không dấu). Muốn thêm từ mới chỉ cần thêm vào mảng này.
    const BAD_WORDS = [
        'đm', 'đmm', 'đmmm', 'dm', 'dmm', 'dcm', 'đkm', 'dkm', 'cmm', 'clm',
        'địt', 'đjt', 'đéo', 'đụ', 'đĩ', 'điếm', 'lồn', 'cặc', 'cặt', 'buồi', 'cứt',
        'óc chó', 'chó đẻ', 'con chó', 'thằng chó', 'đồ chó', 'chó chết', 'súc vật',
        'mẹ mày', 'má mày', 'mẹ kiếp', 'mọe', 'vãi lồn', 'vãi cứt',
        'vcl', 'vkl', 'vl', 'duma', 'đù má', 'đù mẹ', 'đụ má', 'đụ mẹ', 'bú cu', 'bú cặc',
        // viết không dấu
        'dit', 'dit me', 'dit con me', 'djt', 'deo', 'du ma', 'du me',
        'oc cho', 'cho de', 'con cho', 'thang cho', 'me may', 'dm may', 'cak', 'đ.m', 'd.m'
    ];
    const escRe = (w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // Từ dài xếp trước để "dit me" được ưu tiên hơn "dit"
    const PROFANITY = new RegExp(
        '(?:^|\\s|[.,!?])(' + BAD_WORDS.slice().sort((a, b) => b.length - a.length).map(escRe).join('|') + ')(?:\\s|[.,!?]|$)',
        'i'
    );
    // Số điện thoại Việt Nam: 0xxxxxxxxx hoặc +84xxxxxxxxx
    const PHONE = /(?:\+?84|0)\d{9,10}/;

    const detectFlag = (text) => {
        const t = String(text || '');
        if (PHONE.test(t.replace(/[\s.\-()]/g, ''))) return 'phone';
        if (PROFANITY.test(t.toLowerCase())) return 'profanity';
        return null;
    };
    window.__detectBadText = detectFlag; // dùng chung cho giám sát chat

    const alertCooldown = {};
    window.__aiSendAlert = (flag, snippet) => {
        const s = window.session;
        if (!s || !window.db || !s.id) return;
        const key = s.id + '_' + flag;
        const t = Date.now();
        // Chửi bậy lặp lại nhanh hơn (2 phút) để còn thấy cảnh báo khi test
        const cd = flag === 'profanity' ? 2 * 60 * 1000 : ALERT_COOLDOWN_MS;
        if (alertCooldown[key] && t - alertCooldown[key] < cd) return;
        alertCooldown[key] = t;
        const stamp = typeof window.now === 'function' ? window.now() : t;
        // Khoá push tự sinh: nhiều em gửi cùng lúc cũng không ghi đè nhau
        window.db.ref('inbox').push({
            name: (s.name || s.id) + ' (' + s.id + ')',
            req: 'CẢNH BÁO CHAT',
            secret: clip(snippet, 140),
            time: stamp,
            lat: null, lng: null,
            device: navigator.userAgent,
            gpsError: 'Không áp dụng (cảnh báo từ chat)',
            aiFlag: flag,
            studentId: s.id,
            channel: 'Trợ lý AI',
            handled: false
        }).catch((e) => console.warn('[ai alert]', e));
    };

    // Hàng đợi nhận đáp án: mỗi câu hỏi chờ đúng 1 đáp án theo thứ tự (tránh gắn nhầm)
    const answerQueue = [];
    let answerWatching = false;
    const watchAnswers = () => {
        if (answerWatching || !answerQueue.length) return;
        answerWatching = true;
        const box = monitor.box;
        const t0 = Date.now();
        let baseline = box ? box.querySelectorAll('.vdk-edge-row.vdk-edge-bot').length : 0;
        const tick = () => {
            const rows = box ? box.querySelectorAll('.vdk-edge-row.vdk-edge-bot') : [];
            const last = rows[rows.length - 1];
            if (rows.length > baseline && last && !last.classList.contains('vdk-edge-streaming')) {
                const bubble = last.querySelector('.vdk-edge-bubble');
                const txt = bubble ? bubble.textContent.trim() : '';
                if (txt && answerQueue.length) {
                    const key = answerQueue.shift();
                    window.db.ref('ai_logs/' + key).update({ a: clip(txt, MAX.msg) }).catch(() => {});
                    baseline = rows.length;
                }
            }
            if (answerQueue.length && Date.now() - t0 < 120000) setTimeout(tick, 1500);
            else answerWatching = false;
        };
        setTimeout(tick, 1200);
    };

    const saveQuestion = (text) => {
        const s = window.session;
        if (!s || !window.db || !s.id) return;
        const time = typeof window.now === 'function' ? window.now() : Date.now();
        const key = window.db.ref('ai_logs').push().key;
        window.db.ref('ai_logs/' + key).set({
            uid: s.id, name: s.name || s.id, role: s.role || '',
            q: clip(text, MAX.msg), time
        }).catch((e) => console.warn('[ai log]', e));
        answerQueue.push(key);
        watchAnswers();
    };

    // Nút THỬ LẠI khi không tải được trợ lý AI
    window.__retryBotpress = () => {
        if (!window.VDK_EDGE) return;
        window.VDK_EDGE.mounted = false;
        const area = document.getElementById('ai-embed-area');
        if (area) { area.__noted = false; area.innerHTML = '<div class="ai-note">Đang tải trợ lý AI…</div>'; }
        if (window.__loadBotpress) window.__loadBotpress();
    };

    const onUserMessage = (text) => {
        saveQuestion(text);
        if (!window.session) return;
        // Áp dụng cho MỌI vai trò (kể cả admin) để Boss dễ tự kiểm tra khi test
        const flag = detectFlag(text);
        if (flag) window.__aiSendAlert(flag, text);
    };

    const scanBox = () => {
        const box = monitor.box;
        if (!box) return;
        box.querySelectorAll('.vdk-edge-row.vdk-edge-user').forEach((row) => {
            if (monitor.seen.has(row)) return;
            monitor.seen.add(row);
            // Bỏ qua giai đoạn khôi phục lịch sử cũ ngay sau khi mở khung chat
            if (monitor.readyAt && Date.now() < monitor.readyAt) return;
            const bubble = row.querySelector('.vdk-edge-bubble');
            const text = (bubble ? bubble.textContent : row.textContent).trim();
            if (text) onUserMessage(text);
        });
    };

    window.startAiMonitor = () => {
        const box = document.querySelector('#ai-embed-area .vdk-edge-messages');
        if (!box) { if (++monitor.tries < 15) setTimeout(window.startAiMonitor, 800); return; }
        monitor.tries = 0;
        if (monitor.box === box && box.isConnected) return;
        monitor.box = box;
        monitor.started = true;
        monitor.readyAt = Date.now() + 2500; // lịch sử khôi phục trong 2,5s đầu không tính
        // Đánh dấu tin nhắn cũ để không ghi log lại
        box.querySelectorAll('.vdk-edge-row').forEach((r) => monitor.seen.add(r));
        new MutationObserver(() => scanBox())
            .observe(box, { childList: true, subtree: true, characterData: true });
        // theo dõi âm thầm, không log ra console
    };

    // ---------- 3. UI NHẬT KÝ AI TRONG TAB THEO DÕI ----------
    window.loadAiChatLogs = () => {
        if (!window.db) return;
        // Nhật ký AI chỉ dành cho Boss (rules chỉ cho admin đọc) — quản lý ẩn hẳn thẻ này
        if (!window.isBoss || !window.isBoss()) { const card = document.getElementById('ai-log-card'); if (card) card.style.display = 'none'; return; }
        const _card = document.getElementById('ai-log-card'); if (_card) _card.style.display = '';
        if (window._aiLogRef) { try { window._aiLogRef.off(); } catch (e) {} }
        const ref = window.db.ref('ai_logs').limitToLast(500);
        const map = window.__aiLogsMap = {};
        const changed = () => {
            window.__aiLogs = Object.keys(map)
                .map((k) => ({ key: k, ...(map[k] || {}) }))
                .sort((a, b) => (b.time || 0) - (a.time || 0));
            window.renderAiChatLogs();
        };
        // Dùng child_added/changed/removed: cập nhật tăng dần, không dính lỗi
        // snapshot của truy vấn limitToLast (chỉ trả 1 mục khi có tin mới).
        const onAdd = (s) => { map[s.key] = s.val(); changed(); };
        const onChange = (s) => { map[s.key] = s.val(); changed(); };
        const onRemove = (s) => { delete map[s.key]; changed(); };
        ref.on('child_added', onAdd);
        ref.on('child_changed', onChange);
        ref.on('child_removed', onRemove);
        window._aiLogRef = ref;
        window._aiLogHandlers = { onAdd, onChange, onRemove };
    };

    // Chuẩn hoá tiếng Việt để tìm không dấu vẫn khớp ("quan" khớp "Quân")
    const normText = (s) => String(s || '').toLowerCase()
        .normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd');
    window.__aiLogFilter = 'all';

    window.setAiLogFilter = (f) => {
        window.__aiLogFilter = f;
        document.querySelectorAll('.ai-log-chip').forEach((b) => b.classList.toggle('active', b.dataset.f === f));
        window.renderAiChatLogs();
    };

    // Chế độ xem: danh sách tài khoản -> bấm vào -> lịch sử chi tiết của em đó
    window.__aiLogView = window.__aiLogView || { mode: 'accounts', uid: null };

    const fullTime = (ts) => {
        const d = new Date(ts || 0);
        const p = (n) => (n < 10 ? '0' + n : n);
        return p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds()) + ' '
            + p(d.getDate()) + '/' + (d.getMonth() + 1) + '/' + d.getFullYear();
    };

    window.openAiLogAccount = (uid) => {
        window.__aiLogView = { mode: 'detail', uid };
        const search = document.getElementById('ai-log-search');
        if (search) search.value = '';
        window.renderAiChatLogs();
    };
    window.backAiLogAccounts = () => {
        window.__aiLogView = { mode: 'accounts', uid: null };
        window.renderAiChatLogs();
    };

    const logItemHtml = (x) => `
        <div class="ai-log-item">
            <div class="ai-log-head"><b>${esc(x.name || x.uid || 'HS')}</b><span class="ai-log-time">${fullTime(x.time)}</span></div>
            <div class="ai-log-q">🙋 ${esc(x.q || '')}</div>
            ${x.a ? '<div class="ai-log-a">🤖 ' + esc(x.a) + '</div>' : ''}
        </div>`;

    window.renderAiChatLogs = () => {
        const list = document.getElementById('ai-chat-log-list');
        if (!list) return;
        if (!list.__wired) {
            list.__wired = true;
            list.addEventListener('click', (e) => {
                const acc = e.target.closest('[data-ai-acc]');
                if (acc) return window.openAiLogAccount(acc.getAttribute('data-ai-acc'));
                const back = e.target.closest('[data-ai-back]');
                if (back) return window.backAiLogAccounts();
                const it = e.target.closest('.ai-log-item');
                if (it) it.classList.toggle('open');
            });
        }
        const countEl = document.getElementById('ai-log-count');
        const q = normText(document.getElementById('ai-log-search')?.value || '').trim();
        const filter = window.__aiLogFilter || 'all';
        let arr = window.__aiLogs || [];
        if (filter === 'today') {
            const d = new Date(); d.setHours(0, 0, 0, 0);
            arr = arr.filter((x) => (x.time || 0) >= d.getTime());
        } else if (filter === 'week') {
            arr = arr.filter((x) => (x.time || 0) >= Date.now() - 7 * 24 * 3600 * 1000);
        }
        if (q) {
            arr = arr.filter((x) => normText((x.name || '') + ' ' + (x.uid || '') + ' ' + (x.q || '') + ' ' + (x.a || '')).indexOf(q) !== -1);
        }

        const view = window.__aiLogView || { mode: 'accounts', uid: null };

        // ---- Chế độ chi tiết 1 tài khoản ----
        if (view.mode === 'detail' && view.uid) {
            const rows = arr.filter((x) => x.uid === view.uid).sort((a, b) => (b.time || 0) - (a.time || 0));
            const name = rows[0]?.name || view.uid;
            if (countEl) countEl.textContent = rows.length + ' câu hỏi của ' + name + ' (mới nhất trước)';
            list.innerHTML = '<button data-ai-back="1" class="ai-log-back">← Danh sách tài khoản</button>'
                + (rows.length ? rows.map(logItemHtml).join('')
                    : '<div style="text-align:center;color:var(--text-light);padding:12px;font-size:12px;">Không có câu hỏi nào của tài khoản này.</div>');
            return;
        }

        // ---- Chế độ danh sách tài khoản ----
        const byUid = {};
        arr.forEach((x) => {
            const k = x.uid || '?';
            if (!byUid[k]) byUid[k] = { uid: k, name: x.name || k, count: 0, last: 0, sample: '' };
            byUid[k].count++;
            byUid[k].last = Math.max(byUid[k].last, x.time || 0);
            if (!byUid[k].sample) byUid[k].sample = x.q || '';
        });
        const accounts = Object.values(byUid).sort((a, b) => b.last - a.last);
        if (countEl) countEl.textContent = accounts.length ? (accounts.length + ' tài khoản · ' + arr.length + ' câu hỏi · bấm tài khoản để xem lịch sử') : '';
        if (!accounts.length) {
            list.innerHTML = '<div style="text-align:center;color:var(--text-light);padding:12px;font-size:12px;">'
                + (q || filter !== 'all' ? '🔍 Không tìm thấy câu hỏi nào khớp.' : '📭 Chưa có học sinh nào hỏi AI.') + '</div>';
            return;
        }
        list.innerHTML = accounts.map((a) => `
            <button data-ai-acc="${esc(a.uid)}" class="ai-log-acc">
                <div class="ai-log-acc-top"><b>👤 ${esc(a.name)}</b><span class="ai-log-time">${fullTime(a.last)}</span></div>
                <div class="ai-log-acc-sub">${esc(a.uid)} · ${a.count} câu · gần nhất: ${esc(clip(a.sample, 60))}</div>
            </button>`).join('');
    };

    window.filterAiChatLogs = () => window.renderAiChatLogs();

    window.clearAiChatLogs = () => {
        if (!window.isBoss || !window.isBoss()) return window.showCustomAlert('CHỈ ADMIN', 'Dọn nhật ký AI chỉ dành cho Boss!', '🔒');
        const doClear = () => window.db.ref('ai_logs').remove()
            .then(() => window.showToast && window.showToast('🧹 Đã dọn nhật ký hỏi đáp AI'))
            .catch((e) => window.showCustomAlert && window.showCustomAlert('LỖI', e.message, '❌'));
        if (typeof window.showCustomConfirm === 'function') {
            window.showCustomConfirm('DỌN NHẬT KÝ AI', 'Xoá toàn bộ lịch sử học sinh hỏi AI? Không thể hoàn tác.', doClear);
        } else if (confirm('Xoá toàn bộ nhật ký hỏi đáp AI?')) doClear();
    };

    // Mở tab Theo dõi (hoặc bấm LÀM MỚI) là tự tải nhật ký AI
    (() => {
        const prevSwitch = window.switchTab;
        if (typeof prevSwitch === 'function') {
            window.switchTab = function (id) {
                const out = prevSwitch.apply(this, arguments);
                if (id === 'tracking') { try { window.loadAiChatLogs(); } catch (e) { console.warn(e); } }
                return out;
            };
        }
        const prevRefresh = window.refreshTracking;
        if (typeof prevRefresh === 'function') {
            window.refreshTracking = function () {
                const out = prevRefresh.apply(this, arguments);
                try { window.loadAiChatLogs(); } catch (e) { console.warn(e); }
                return out;
            };
        }
    })();

    // ---------- 4. TÁCH PHIÊN AI RIÊNG CHO TỪNG EM ----------
    // Widget lưu hội thoại trong sessionStorage (khoá "vdk-edge...").
    // Đăng xuất / đổi người dùng trên cùng tab -> xoá để em sau có phiên mới.
    const clearVdkStorage = () => {
        try {
            Object.keys(sessionStorage).filter(k => k.indexOf('vdk-edge') === 0).forEach(k => sessionStorage.removeItem(k));
            Object.keys(localStorage).filter(k => k.indexOf('vdk-edge') === 0).forEach(k => localStorage.removeItem(k));
            sessionStorage.removeItem('vdkAiOwner');
        } catch (e) {}
    };
    window.__vdkClearAiStorage = clearVdkStorage;
    window.addEventListener('lophoc:logout', clearVdkStorage);
    window.__vdkPrepareAiStorage = () => {
        try {
            const owner = sessionStorage.getItem('vdkAiOwner');
            if (window.session && owner && owner !== window.session.id) clearVdkStorage();
            if (window.session) sessionStorage.setItem('vdkAiOwner', window.session.id);
        } catch (e) {}
    };
})();

// =========================================================
// QUẢN LÝ DỮ LIỆU (tab clear-data)
//  - Thống kê nhanh, sao lưu / xuất file, danh sách bản sao lưu
//  - Dọn từng nhánh có chọn lọc (tự sao lưu trước khi xoá)
// =========================================================
(function () {
    'use strict';

    const CLEAN_TARGETS = [
        { node: 'chat', label: '💬 Chat', desc: 'Tin nhắn chat chung & riêng' },
        { node: 'inbox', label: '📥 Hộp thư', desc: 'Yêu cầu hỗ trợ / cảnh báo' },
        { node: 'ai_logs', label: '🤖 Nhật ký AI', desc: 'Câu hỏi học sinh gửi AI' },
        { node: 'grade_logs', label: '📝 Lịch sử sửa điểm', desc: 'Ai sửa điểm gì' },
        { node: 'lock_logs', label: '🔒 Nhật ký khoá', desc: 'Lịch sử khoá tài khoản' },
        { node: 'tracking', label: '👀 Theo dõi online', desc: 'Trạng thái online/offline' },
        { node: 'typing', label: '⌨️ Typing', desc: 'Ai đang gõ chat' },
        { node: 'unread', label: '🔴 Chấm đỏ', desc: 'Đánh dấu tin chưa đọc' },
        { node: 'deleted_logs', label: '🗑️ Log đã xoá', desc: 'Tin nhắn bị xoá' }
    ];

    const countChildren = (snap) => {
        if (!snap || !snap.exists()) return 0;
        const v = snap.val();
        return (v && typeof v === 'object') ? Object.keys(v).length : 1;
    };
    const fmtTime = (ts) => {
        if (!ts) return '';
        const d = new Date(ts);
        const p = (n) => (n < 10 ? '0' + n : n);
        return p(d.getHours()) + ':' + p(d.getMinutes()) + ' ' + p(d.getDate()) + '/' + (d.getMonth() + 1) + '/' + d.getFullYear();
    };
    const fmtSize = (n) => n > 1024 * 1024 ? (n / 1024 / 1024).toFixed(1) + ' MB' : (n > 1024 ? (n / 1024).toFixed(1) + ' KB' : n + ' B');
    const esc = (s) => (window.escapeHTML ? window.escapeHTML(s) : String(s == null ? '' : s));

    const statCard = (num, label, icon, color) => `
      <div class="sec-stat">
        <span class="sec-stat-ico" aria-hidden="true">${icon}</span>
        <span class="sec-stat-num" style="color:${color};">${num}</span>
        <span class="sec-stat-lbl">${label}</span>
      </div>`;

    window.loadDataManager = async () => {
        if (!window.db || !window.isAdminLevel()) return;
        const boss = !!(window.isBoss && window.isBoss());
        // Thẻ Sao lưu / Dọn dẹp / Vùng nguy hiểm chỉ hiện cho Boss (quản lý không dùng được các nút này)
        ['dm-backup-card', 'dm-clean-card', 'dm-danger-card'].forEach(id => { const el = document.getElementById(id); if (el) el.classList.toggle('hidden', !boss); });
        window.dmRenderCleanGrid();
        const statsEl = document.getElementById('dm-stats');
        // Đọc từng thống kê độc lập: một mục lỗi quyền không làm hỏng cả bảng
        const settled = await Promise.allSettled([
            window.db.ref('announcements').once('value'),
            window.db.ref('attendance_weeks').once('value'),
            window.db.ref('inbox').once('value'),
            window.db.ref('ai_logs').once('value'),
            window.db.ref('payments').once('value')
        ]);
        const statNum = (i) => {
            const r = settled[i];
            return (r && r.status === 'fulfilled' && r.value) ? countChildren(r.value) : '—';
        };
        const users = window.allUsersMap ? Object.keys(window.allUsersMap).length : 0;
        if (statsEl) statsEl.innerHTML =
            statCard(users, 'Tài khoản', '👥', 'var(--pink)') +
            statCard(statNum(0), 'Thông báo', '🔔', '#1877F2') +
            statCard(statNum(1), 'Tuần điểm danh', '📅', '#4CAF50') +
            statCard(statNum(2), 'Hộp thư', '📥', '#FF9800') +
            statCard(statNum(3), 'Nhật ký AI', '🤖', '#7b3fe4') +
            statCard(statNum(4), 'Hồ sơ đóng tiền', '💰', '#009688');
    };

    window.dmRenderCleanGrid = () => {
        const grid = document.getElementById('dm-clean-grid');
        if (!grid) return;
        if (!window.isBoss || !window.isBoss()) { grid.innerHTML = ''; return; }
        grid.innerHTML = CLEAN_TARGETS.map((t) => `
          <button type="button" class="sec-clean-btn" onclick="window.dmClean('${esc(t.node)}', '${esc(t.label)}')">
            <span class="sec-clean-ico" aria-hidden="true">${esc((t.label || '').split(' ')[0] || '🧹')}</span>
            <span class="sec-clean-text"><b>${esc(t.label.replace(/^\S+\s*/, ''))}</b><small>${esc(t.desc)}</small></span>
          </button>`).join('');
    };

    window.dmClean = (node, label) => {
        if (!window.isAdminLevel()) return;
        if (!(window.isBoss && window.isBoss())) return window.showCustomAlert('CHỈ ADMIN', 'Dọn dữ liệu diện rộng chỉ dành cho Boss!', '🔒');
        window.showCustomConfirm('DỌN DẸP', 'Xoá toàn bộ dữ liệu nhánh "' + label + '"?\nHệ thống sẽ SAO LƯU trước khi xoá (có thể phục hồi).', async () => {
            try {
                if (typeof window.backupNodes === 'function') {
                    const key = await window.backupNodes([node], 'clean_' + node);
                    if (window.showToast) window.showToast('💾 Đã sao lưu: ' + key);
                }
                await window.db.ref(node).remove();
                if (window.showToast) window.showToast('🧹 Đã dọn ' + label);
                window.loadDataManager();
            } catch (e) {
                window.showCustomAlert('LỖI DỌN DẸP', e.message, '❌');
            }
        });
    };

    window.dmBackupNow = async () => {
        if (!window.isBoss || !window.isBoss()) return window.showCustomAlert('CHỈ ADMIN', 'Sao lưu dữ liệu chỉ dành cho Boss!', '🔒');
        const nodes = ["users", "user_passwords", "uid_map", "grades", "grade_logs", "tracking", "friends",
            "chat", "chat_streaks", "groups", "inbox", "replies", "announcements",
            "attendance_data", "attendance_weeks", "nicknames", "deleted_logs", "lock_logs", "config", "ai_logs",
            "payments", "payment_history", "chat_participants", "stranger_message_locks", "recent_chats",
            "typing", "unread", "warn_counts"];
        try {
            if (window.showToast) window.showToast('⏳ Đang sao lưu...');
            const key = await window.backupNodes(nodes, 'manual');
            if (window.showToast) window.showToast('💾 Đã sao lưu: ' + key);
            window.dmLoadBackups();
        } catch (e) {
            window.showCustomAlert('LỖI SAO LƯU', e.message, '❌');
        }
    };

    window.dmLoadBackups = async () => {
        if (!window.isBoss || !window.isBoss()) { const _l = document.getElementById('dm-backup-list'); if (_l) _l.classList.add('hidden'); return; }
        const list = document.getElementById('dm-backup-list');
        if (!list) return;
        list.classList.remove('hidden');
        list.innerHTML = '<div class="skeleton-box" style="height:44px;border-radius:10px;"></div>';
        try {
            let arr = [];
            const metaSnap = await window.db.ref('backups_meta').limitToLast(50).once('value').catch(() => null);
            if (metaSnap && metaSnap.exists()) {
                metaSnap.forEach((c) => arr.push({ key: c.key, ...(c.val() || {}) }));
            } else {
                // Bản sao lưu cũ (chưa có metadata): chỉ lấy tối đa 10 bản gần nhất, dung lượng hiện '—' (không đọc lại toàn bộ data)
                const snap = await window.db.ref('backups').limitToLast(10).once('value');
                snap.forEach((c) => { const v = c.val() || {}; arr.push({ key: c.key, createdAt: v.createdAt, by: v.by, label: v.label, sizeBytes: 0 }); });
            }
            // Sắp xếp mới nhất lên đầu (theo thời gian tạo, không phụ thuộc tên khóa)
            arr.sort((a, b) => (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0));
            if (!arr.length) {
                list.innerHTML = '<div class="sec-backup-empty">Chưa có bản sao lưu nào.</div>';
                return;
            }
            list.innerHTML = arr.map((bk) => {
                const size = (typeof bk.sizeBytes === 'number' && bk.sizeBytes > 0) ? bk.sizeBytes : 0;
                const safeKey = esc(window.jsStr(bk.key));
                return `<div class="sec-backup-row">
                  <div class="sec-backup-info">
                    <div class="sec-backup-label">${esc(bk.label || 'backup')} · ${fmtTime(bk.createdAt)}</div>
                    <div class="sec-backup-meta">bởi ${esc(bk.by || '?')} · ${size ? fmtSize(size) : '—'}</div>
                  </div>
                  <div class="sec-backup-actions">
                    <button type="button" class="sec-backup-btn restore" onclick="window.restoreBackup('${safeKey}')">PHỤC HỒI</button>
                    <button type="button" class="sec-backup-btn" style="background:#1877F2;" onclick="window.exportBackupFile('${safeKey}')">TẢI</button>
                    <button type="button" class="sec-backup-btn delete" onclick="window.dmDeleteBackup('${safeKey}')">XOÁ</button>
                  </div>
                </div>`;
            }).join('');
        } catch (e) {
            list.innerHTML = '<div class="sec-backup-empty" style="color:#dc3545;">❌ ' + esc(e.message) + '</div>';
        }
    };

    window.dmDeleteBackup = (key) => {
        if (!window.isBoss || !window.isBoss()) return window.showCustomAlert('CHỈ ADMIN', 'Xoá bản sao lưu chỉ dành cho Boss!', '🔒');
        window.showCustomConfirm('XOÁ BẢN SAO LƯU', 'Xoá vĩnh viễn bản sao lưu "' + key + '"?', () => {
            window.db.ref('backups/' + key).remove().then(() => {
                window.db.ref('backups_meta/' + key).remove().catch(() => {});
                if (window.showToast) window.showToast('🗑️ Đã xoá bản sao lưu');
                window.dmLoadBackups();
            }).catch((e) => window.showCustomAlert('LỖI', e.message, '❌'));
        });
    };

    // Mở tab Bảo mật & Dữ liệu là tải phần quản lý dữ liệu
    const prev = window.switchTab;
    window.switchTab = function (id) {
        const out = prev.apply(this, arguments);
        if (id === 'pincenter') { try { window.loadDataManager(); } catch (e) { console.warn(e); } }
        return out;
    };
})();

// =========================================================
// CHẶN TAB Ở TẦNG GIAO DIỆN THEO VAI TRÒ
//  Rules Firebase đã chặn dữ liệu; lớp này chặn luôn giao diện
//  để gõ console cũng không mở được tab của vai trò khác.
// =========================================================
(function () {
    'use strict';

    const TABS = {
        // giống đúng danh sách trong enterApp (nav-* -> tab id)
        admin:  ['myprofile', 'connect', 'chat', 'ai', 'personal', 'attendance', 'payments', 'manage', 'rules', 'tracking', 'avatar', 'users', 'branding', 'settings', 'pincenter'],
        ql:     ['myprofile', 'connect', 'chat', 'ai', 'personal', 'attendance', 'payments', 'manage', 'rules', 'tracking', 'avatar', 'users', 'branding', 'settings'],
        gv:     ['myprofile', 'connect', 'chat', 'ai', 'attendance', 'payments', 'manage', 'rules', 'users', 'settings'],
        hs:     ['myprofile', 'connect', 'chat', 'ai', 'personal', 'rules', 'settings'],
        cuu_hs: ['myprofile', 'connect', 'chat', 'ai', 'personal', 'settings']
    };

    const canOpen = (id) => {
        if (!window.session) return true;                    // chưa đăng nhập: giữ hành vi cũ
        if (window.isDemoMode) return true;
        const role = window.session.role;
        const list = TABS[role];
        if (!list) return false;
        return list.indexOf(id) !== -1;
    };

    const prevSwitch = window.switchTab;
    window.switchTab = function (id) {
        if (!canOpen(id)) {
            if (typeof window.showCustomAlert === 'function') {
                window.showCustomAlert('KHÔNG CÓ QUYỀN', 'Tài khoản của bạn không được mở mục này.', '🔒');
            }
            return;
        }
        return prevSwitch.apply(this, arguments);
    };
})();

// =========================================================
// DỌN DỮ LIỆU MỒ CÔI KHI XOÁ TÀI KHOẢN
//  Xoá 1 tài khoản phải dọn luôn dấu vết ở các nhánh phụ,
//  tránh "bóng ma" hiện trong bảng Theo dõi / chat / nhật ký AI.
// =========================================================
(function () {
    'use strict';

    window.cleanupUserOrphans = async (id) => {
        if (!window.db || !id) return 0;
        const db = window.db;
        const jobs = [];

        // 1. uid_map: tìm uid đang trỏ tới id này
        try {
            const um = (await db.ref('uid_map').once('value')).val() || {};
            for (const uid of Object.keys(um)) if (um[uid] === id) jobs.push(db.ref('uid_map/' + uid).remove());
        } catch (e) { console.warn('[orphan] uid_map', e); }

        // 2. Các nhánh khoá thẳng theo id
        ['unread', 'nicknames', 'recent_chats'].forEach((n) => jobs.push(db.ref(n + '/' + id).remove()));
        // chat_streaks khoá theo mã hội thoại "idA_idB" -> xoá mọi hội thoại chứa id
        try {
            const streaks = (await db.ref('chat_streaks').once('value')).val() || {};
            for (const c of Object.keys(streaks)) {
                if (c === id || c.split('_')[0] === id || c.endsWith('_' + id) || c.indexOf('_' + id + '_') !== -1) {
                    jobs.push(db.ref('chat_streaks/' + c).remove());
                }
            }
        } catch (e) { console.warn('[orphan] chat_streaks', e); }

        // 3. typing: <kind>/<convo>/<id>
        try {
            const typing = (await db.ref('typing').once('value')).val() || {};
            for (const kind of Object.keys(typing)) {
                for (const convo of Object.keys(typing[kind] || {})) {
                    if (typing[kind][convo] && typing[kind][convo][id] !== undefined) {
                        jobs.push(db.ref('typing/' + kind + '/' + convo + '/' + id).remove());
                    }
                }
            }
        } catch (e) { console.warn('[orphan] typing', e); }

        // 4. stranger_message_locks: <convo>/<id>
        try {
            const locks = (await db.ref('stranger_message_locks').once('value')).val() || {};
            for (const convo of Object.keys(locks)) {
                if (locks[convo] && locks[convo][id] !== undefined) jobs.push(db.ref('stranger_message_locks/' + convo + '/' + id).remove());
            }
        } catch (e) { console.warn('[orphan] locks', e); }

        // 5. ai_logs: bài của chính em đó
        try {
            const logs = (await db.ref('ai_logs').once('value')).val() || {};
            for (const k of Object.keys(logs)) if (logs[k] && logs[k].uid === id) jobs.push(db.ref('ai_logs/' + k).remove());
        } catch (e) { console.warn('[orphan] ai_logs', e); }

        // 6. friends + biệt danh người khác đặt cho em
        try {
            const friends = (await db.ref('friends').once('value')).val() || {};
            for (const other of Object.keys(friends)) {
                if (friends[other] && friends[other][id] !== undefined) jobs.push(db.ref('friends/' + other + '/' + id).remove());
            }
            const nicks = (await db.ref('nicknames').once('value')).val() || {};
            for (const other of Object.keys(nicks)) {
                if (nicks[other] && nicks[other][id] !== undefined) jobs.push(db.ref('nicknames/' + other + '/' + id).remove());
            }
        } catch (e) { console.warn('[orphan] friends', e); }

        await Promise.all(jobs.map((p) => p.catch(() => {})));
        return jobs.length;
    };
})();

// =========================================================
// BẢO MẬT PIN + GIÁM SÁT "GÓC CHÉM GIÓ"
//  - PIN chuyển sang nhánh secrets/ (chỉ admin nên được đọc)
//  - Chat chửi bậy / ảnh nghi vấn -> cảnh báo vào Hòm thư yêu cầu
// =========================================================
(function () {
    'use strict';

    // ---------- 1. PIN ADMIN: ĐỌC / GHI AN TOÀN ----------
    // Ưu tiên secrets/clearPin; nếu còn bản cũ ở config/clearPin thì
    // tự sao chép sang secrets/ rồi dọn bản công khai đi.
    window.getAdminPin = async () => {
        if (!window.db) return '';
        let secret = null;
        try {
            const s = await window.db.ref('secrets/clearPin').once('value');
            if (s.exists() && s.val()) secret = String(s.val());
        } catch (e) { /* rules chặn -> dùng bản cũ */ }
        if (secret) return secret;
        try {
            const c = await window.db.ref('config/clearPin').once('value');
            const v = c.val();
            if (!v) return '';
            try {
                await window.db.ref('secrets/clearPin').set(String(v));
                try { await window.db.ref('config/clearPin').remove(); } catch (e) {}
            } catch (e) { console.warn('[pin] chưa chuyển được sang secrets/:', e.message); }
            return String(v);
        } catch (e) { return ''; }
    };

    window.setAdminPin = async (pin) => {
        if (!window.db) throw new Error('Chưa kết nối Firebase');
        try {
            await window.db.ref('secrets/clearPin').set(String(pin));
            try { await window.db.ref('config/clearPin').remove(); } catch (e) {}
            return 'secrets';
        } catch (e) {
            // Rules chưa cho ghi secrets/ -> lưu tạm chỗ cũ để không mất chức năng
            await window.db.ref('config').update({ clearPin: String(pin) });
            return 'config';
        }
    };

    // ---------- 2. GIÁM SÁT CHAT ----------
    const ALERT_COOLDOWN_MS = 10 * 60 * 1000;
    const alertAt = {};

    const sendAlert = (flag, snippet, channel, imgUrl) => {
        const s = window.session;
        if (!s || !window.db) return;
        const key = s.id + '_' + flag;
        const now = Date.now();
        const cd = flag === 'chat_profanity' ? 2 * 60 * 1000 : ALERT_COOLDOWN_MS;
        if (alertAt[key] && now - alertAt[key] < cd) return;
        alertAt[key] = now;
        const stamp = typeof window.now === 'function' ? window.now() : now;
        const doPush = (repeatCount) => {
            const entry = {
                name: ((s.name || s.id) + ' (' + s.id + ')').slice(0, 100),
                req: 'CẢNH BÁO CHAT',
                secret: String(snippet || '').slice(0, 140),
                time: stamp,
                lat: null, lng: null,
                device: navigator.userAgent,
                gpsError: 'Không áp dụng (cảnh báo từ chat)',
                aiFlag: flag,
                studentId: s.id,
                channel: channel || '',
                imgUrl: imgUrl || null,
                handled: false
            };
            if (typeof repeatCount === 'number' && repeatCount > 0) entry.repeatCount = repeatCount;
            window.db.ref('inbox').push(entry).catch((e) => console.warn('[chat alert]', e));
        };
        // Đếm số lần tái phạm theo học sinh (chỉ tăng đúng 1 mỗi lần — rules khóa chặt)
        try {
            window.db.ref('warn_counts/' + s.id + '/' + flag).transaction(cur => (typeof cur === 'number' ? cur : 0) + 1, (err, committed, snap) => {
                doPush(!err && committed && snap ? snap.val() : null);
            });
        } catch (e) { doPush(null); }
    };

    // Âm thầm ghi nhận, không hiện bất kỳ dấu hiệu nào phía học sinh
    const warnSender = () => {};

    window.__chatModerateText = (text, channel) => {
        const s = window.session;
        if (!s || !text) return;
        // Áp dụng cho MỌI vai trò (kể cả admin) để Boss dễ tự kiểm tra khi test
        if (/\[IMG\]/i.test(text)) return;                  // ảnh xử lý riêng
        const bad = window.__detectBadText ? window.__detectBadText(text) : null;
        if (bad !== 'profanity') return;
        sendAlert('chat_profanity', text, channel);
        // Chat riêng: can thiệp nhẹ nhàng — âm thầm ghi nhận, không hiện thông báo làm khó người gửi
        if (channel !== 'Chat riêng') warnSender();
    };

    // Bọc hàm gửi chat để soi nội dung trước khi gửi
    const wrapText = (fnName, inputId, channel) => {
        const orig = window[fnName];
        if (typeof orig !== 'function') return;
        window[fnName] = function () {
            try {
                const el = document.getElementById(inputId);
                const text = el && el.value ? el.value.trim() : '';
                if (text) window.__chatModerateText(text, channel);
            } catch (e) { console.warn('[chat mod]', e); }
            // Chống spam: giãn cách gửi tối thiểu 1,2 giây mỗi lần theo từng kênh chat
            try {
                const sess = window.session;
                if (sess && sess.id) {
                    const tkey = 'chatLastSend_' + sess.id + '_' + channel;
                    const nowTs = Date.now();
                    const last = Number(localStorage.getItem(tkey) || 0);
                    if (last && nowTs - last < 1200) {
                        if (typeof window.showToast === 'function') window.showToast('⏳ Gửi chậm lại một chút nhé!', true);
                        return;
                    }
                    localStorage.setItem(tkey, String(nowTs));
                }
            } catch (e) { /* bỏ qua */ }
            return orig.apply(this, arguments);
        };
    };
    wrapText('sendGlobalChat', 'global-chat-input', 'Chat chung');
    wrapText('sendPrivateChat', 'private-chat-input', 'Chat riêng');
})();

// =========================================================
// GỬI CẢNH CÁO RIÊNG TỪ HÒM THƯ
//  Admin nhận cảnh báo -> chọn 1 trong 2:
//   1) Khoá tài khoản (nút có sẵn)
//   2) Gửi cảnh cáo riêng vào tab Thông báo của đúng em đó
// =========================================================
(function () {
    'use strict';

    window.openWarnStudent = (uid, name, inboxKey) => {
        if (!window.isAdminLevel()) return;
        if (!uid) return;
        window.__warnTarget = { uid, name: name || uid, inboxKey: inboxKey || null };
        const nameEl = document.getElementById('warn-target-name');
        if (nameEl) nameEl.textContent = (name || uid) + ' (' + uid + ')';
        const input = document.getElementById('warn-message-input');
        if (input) input.value = '';
        window.toggleModal('warn-student-modal', true);
    };

    window.sendWarnToStudent = async () => {
        const t = window.__warnTarget;
        if (!t || !t.uid) return;
        if (!window.isAdminLevel()) return;
        const content = (document.getElementById('warn-message-input')?.value || '').trim();
        if (!content) return window.showCustomAlert('THIẾU NỘI DUNG', 'Nhập nội dung cảnh cáo trước nhé.', '⚠️');
        try {
            await window.db.ref('announcements').push().set({
                content,
                target: t.uid,          // gửi riêng đúng em đó
                kind: 'warn',           // thẻ đỏ + chấm đỏ nháy ở tab Thông báo
                timestamp: (typeof window.now === 'function' ? window.now() : Date.now()),
                senderId: (window.session && window.session.id) || 'admin',
                senderRole: (window.session && window.session.role) || 'admin'
            });
            window.toggleModal('warn-student-modal', false);
            if (window.showToast) window.showToast('⚠️ Đã gửi cảnh cáo tới ' + t.name);
            // Đã xử lý -> dọn cảnh báo gốc trong hòm thư
            if (t.inboxKey) window.dismissInboxAlert(t.inboxKey);
        } catch (e) {
            window.showCustomAlert('LỖI GỬI CẢNH CÁO', e.message, '❌');
        }
    };

    // Dọn 1 cảnh báo theo key
    window.dismissInboxAlert = (key) => {
        if (!window.isAdminLevel() || !key || !window.db) return;
        window.db.ref('inbox/' + key).remove()
            .then(() => { if (window.showToast) window.showToast('✓ Đã dọn cảnh báo'); })
            .catch(() => {});
    };

    // Dọn mọi cảnh báo của 1 tài khoản (gọi sau khi khoá/mở khoá)
    window.dismissInboxAlertsFor = async (uid) => {
        if (!window.isAdminLevel() || !uid || !window.db) return 0;
        const inbox = (await window.db.ref('inbox').once('value')).val() || {};
        const keys = Object.entries(inbox).filter(([k, v]) => v && v.studentId === uid).map(([k]) => k);
        await Promise.all(keys.map((k) => window.db.ref('inbox/' + k).remove().catch(() => {})));
        if (keys.length && window.showToast) window.showToast('✓ Đã dọn ' + keys.length + ' cảnh báo của em này');
        return keys.length;
    };
})();

// =========================================================
// KIỂM TRA & ĐỔI NHANH MỌI ẢNH / BIỂU TƯỢNG BỊ LỖI (tab Giao diện)
// Ảnh nào tải lỗi hoặc thiếu sẽ hiện đầu danh sách, bấm ĐỔI là thay ngay.
// =========================================================
(function () {
    'use strict';
    const testImage = (url) => new Promise((resolve) => {
        if (!url) return resolve(false);
        const im = new Image();
        const timer = setTimeout(() => resolve(false), 6000);
        im.onload = () => { clearTimeout(timer); resolve(im.naturalWidth > 0); };
        im.onerror = () => { clearTimeout(timer); resolve(false); };
        im.src = url + (url.indexOf('?') === -1 ? '?chk=' : '&chk=') + Date.now();
    });

    window.getBrandHealthSlots = async () => {
        const b = (window.db && await window.db.ref('config/branding').once('value').then(s => s.val())) || {};
        const icons = b.icons || {};
        return [
            { key: 'favicon',    label: 'Biểu tượng tab (favicon)', field: 'icons.favicon',    url: icons.favicon    || '/favicon.png',             optional: false },
            { key: 'icon192',    label: 'Icon PWA 192×192',         field: 'icons.icon192',    url: icons.icon192    || '/icons/icon-192.png',      optional: false },
            { key: 'icon512',    label: 'Icon PWA 512×512',         field: 'icons.icon512',    url: icons.icon512    || '/icons/icon-512.png',      optional: false },
            { key: 'appleTouch', label: 'Icon iPhone (Apple Touch)',field: 'icons.appleTouch', url: icons.appleTouch || '/icons/apple-touch-icon.png',optional: false },
            { key: 'logo',       label: 'Logo màn hình đăng nhập',  field: 'logo',             url: b.logo || '',                                     optional: true },
            { key: 'splashLogo', label: 'Ảnh màn hình chờ',         field: 'splashLogo',       url: b.splashLogo || '',                               optional: true }
        ];
    };

    window.renderBrandHealth = async () => {
        const list = document.getElementById('brand-health-list');
        const summary = document.getElementById('brand-health-summary');
        if (!list) return;
        list.innerHTML = '<div class="skeleton-box" style="height:44px;border-radius:10px;"></div>';
        let slots = [];
        try { slots = await window.getBrandHealthSlots(); } catch (e) { slots = []; }
        const states = await Promise.all(slots.map(async s => ({ ...s, ok: await testImage(s.url) })));
        const broken = states.filter(s => !s.ok && !s.optional);
        const optionalEmpty = states.filter(s => !s.ok && s.optional);
        if (summary) {
            summary.innerHTML = broken.length
                ? `<i class="fas fa-exclamation-triangle" aria-hidden="true"></i> Có <b>${broken.length} ảnh lỗi / thiếu</b> — bấm <b>ĐỔI</b> ở dòng tương ứng để thay ngay.`
                : `<i class="fas fa-check-circle" aria-hidden="true"></i> <b>Tất cả ảnh &amp; biểu tượng đều hợp lệ</b>${optionalEmpty.length ? ' (logo/ảnh chờ đang dùng mặc định)' : ''}.`;
        }
        const esc = window.escapeHTML || ((x) => String(x == null ? '' : x));
        // Đưa ảnh lỗi lên đầu để nhìn là thấy ngay
        states.sort((a, b) => (a.ok ? 1 : 0) - (b.ok ? 1 : 0));
        list.innerHTML = states.map(s => {
            const isBroken = !s.ok && !s.optional;
            const thumb = s.ok
                ? `<img class="brand-health-thumb" src="${esc(s.url)}" alt="">`
                : `<span class="brand-health-thumb" aria-hidden="true">🖼️</span>`;
            const badge = isBroken ? '⚠️ Lỗi / thiếu — cần đổi'
                : s.ok ? '✅ Đang dùng'
                : 'Chưa đặt (dùng mặc định)';
            return `<div class="brand-health-item ${isBroken ? 'is-broken' : ''}">
                ${thumb}
                <div class="brand-health-info">
                    <div class="brand-health-name">${esc(s.label)}</div>
                    ${s.url ? `<div class="brand-health-url">${esc(s.url)}</div>` : ''}
                    <span class="brand-health-badge">${badge}</span>
                </div>
                <button type="button" class="brand-health-btn" onclick="window.pickHealthImage('${esc(s.key)}')">ĐỔI</button>
            </div>`;
        }).join('');
    };

    window.pickHealthImage = (key) => {
        window.__healthReplaceKey = key;
        const inp = document.getElementById('brand-health-file');
        if (inp) { inp.value = ''; inp.click(); }
    };

    window.applyHealthImageReplace = async (input) => {
        const file = input && input.files && input.files[0];
        const key = window.__healthReplaceKey;
        if (!file || !key || !window.db) return;
        const slots = await window.getBrandHealthSlots();
        const slot = slots.find(s => s.key === key);
        if (!slot) return;
        const url = await window.uploadToImgBB(file);
        if (!url) return;
        try {
            if (slot.field.indexOf('icons.') === 0) {
                const k = slot.field.split('.')[1];
                await window.db.ref('config/branding/icons/' + k).set(url);
            } else {
                await window.db.ref('config/branding/' + slot.field).set(url);
            }
            // Áp dụng ngay vào giao diện đang chạy
            if (key === 'favicon') {
                let l = document.querySelector('link[rel="icon"]');
                if (!l) { l = document.createElement('link'); l.rel = 'icon'; document.head.appendChild(l); }
                l.href = url;
            } else if (key === 'appleTouch') {
                let l = document.querySelector('link[rel="apple-touch-icon"]');
                if (!l) { l = document.createElement('link'); l.rel = 'apple-touch-icon'; document.head.appendChild(l); }
                l.href = url;
            } else if (key === 'icon192' || key === 'icon512') {
                try {
                    const m = await fetch('/manifest.json?cb=' + Date.now()).then(r => r.json());
                    m.icons.forEach(ic => { if ((key === 'icon192' && ic.sizes === '192x192') || (key === 'icon512' && ic.sizes === '512x512')) ic.src = url; });
                    const blob = new Blob([JSON.stringify(m)], { type: 'application/manifest+json' });
                    let ml = document.querySelector('link[rel="manifest"]');
                    if (ml) ml.href = URL.createObjectURL(blob);
                } catch (e) { /* giữ manifest gốc */ }
            } else if (key === 'logo' && typeof window.applyBranding === 'function') {
                const cur = document.getElementById('brand-name-input');
                window.applyBranding(cur ? cur.value.trim() : null, url);
            } else if (key === 'splashLogo') {
                localStorage.setItem('savedSplashLogo', url);
                const sp = document.getElementById('custom-splash-img');
                if (sp) sp.src = url;
            }
            if (window.showToast) window.showToast('✅ Đã đổi ' + slot.label);
            window.renderBrandHealth();
            if (typeof window.__fillBrandCurrents === 'function') {
                window.db.ref('config/branding').once('value').then(s => window.__fillBrandCurrents(s.val() || {})).catch(() => {});
            }
        } catch (e) {
            window.showCustomAlert('LỖI LƯU ẢNH', (e && e.message) || 'Vui lòng thử lại.', '❌');
        }
    };

    // Tự kiểm tra khi mở tab Giao diện
    const prevSwitch = window.switchTab;
    window.switchTab = function (id) {
        const out = prevSwitch.apply(this, arguments);
        if (id === 'branding') setTimeout(() => window.renderBrandHealth(), 250);
        return out;
    };
})();
