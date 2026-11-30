/* 稳态红利 · 公网只读看板 v2
 * 数据：data/snapshot.enc.json（账户/持仓/月度/推荐/走势/回测）
 *       data/market.enc.json（全市场行情，按需加载）
 * 两者均为 AES-256-GCM 密文，口令只留在浏览器内存/sessionStorage。
 */
(function () {
  "use strict";

  var CORE_URL = "./data/snapshot.enc.json";
  var MKT_URL = "./data/market.enc.json";
  var CHT_URL = "./data/charts.enc.json";
  var SESSION_KEY = "ashare.public.pwd.v1";

  var PAYLOAD = null, DATA = null, PWD = "", MKT = null;
  var MKT_LOADING = false, MKT_FAILED = false;
  var CHT = null, CHT_LOADING = false;
  var VIEW = "overview", YEAR = "全部", SIGDATE = "", SIGKEY = "", TRF = "all";
  var MK_LIMIT = 80, MK_Q = "", MK_SORT = "mcap";
  var CHARTS = {}, RENDERED = {};

  var NAV = [
    ["overview", "总览"], ["positions", "持仓"], ["signals", "选股"],
    ["market", "行情"], ["monthly", "月度"], ["trades", "成交"], ["backtest", "回测"],
  ];

  /* ---------------- 通用 ---------------- */
  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  };
  var nz = function (v) { return v == null || v === "" || !isFinite(v); };
  var norm = function (v, d) {
    if (nz(v)) return "—";
    var x = Math.abs(v) < 5e-5 ? 0 : v;
    return (x >= 0 ? "+" : "") + (x * 100).toFixed(d == null ? 2 : d) + "%";
  };
  var dd = function (v) { return nz(v) ? "—" : (Math.abs(v) * 100).toFixed(2) + "%"; };
  var money = function (v, d) {
    if (nz(v)) return "—";
    return Number(v).toLocaleString("en-US", {
      minimumFractionDigits: d || 0, maximumFractionDigits: d || 0,
    });
  };
  var tone = function (v) {
    if (nz(v)) return "dim";
    if (Math.abs(v) < 1e-4) return "flat";
    return v > 0 ? "up" : "down";
  };
  var plain = function (v, d) { return nz(v) ? "—" : Number(v).toFixed(d == null ? 2 : d); };
  var pctn = function (v, d) { return nz(v) ? "—" : Number(v).toFixed(d == null ? 2 : d) + "%"; };
  var stars = function (r) {
    if (nz(r) || r <= 0) return "—";
    var full = Math.round(r * 2) / 2;
    var n = Math.floor(full);
    return "★".repeat(n) + (full - n >= 0.5 ? "☆" : "") + " " + full.toFixed(1);
  };

  /* ---------------- 解密 ---------------- */
  function b64(s) {
    var bin = atob(s);
    var out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  async function decrypt(pwd, payload) {
    if (!window.crypto || !window.crypto.subtle) {
      throw new Error("当前环境不支持解密，请用 https 地址访问");
    }
    var te = new TextEncoder();
    var baseKey = await crypto.subtle.importKey(
      "raw", te.encode(pwd), "PBKDF2", false, ["deriveKey"]);
    var key = await crypto.subtle.deriveKey({
      name: "PBKDF2",
      salt: b64(payload.kdf.salt),
      iterations: payload.kdf.iter,
      hash: "SHA-256",
    }, baseKey, { name: "AES-GCM", length: 256 }, false, ["decrypt"]);

    var ct = b64(payload.ct), tag = b64(payload.tag);
    var buf = new Uint8Array(ct.length + tag.length);
    buf.set(ct, 0);
    buf.set(tag, ct.length);
    var plainBuf = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: b64(payload.iv) }, key, buf);
    return JSON.parse(new TextDecoder().decode(plainBuf));
  }

  async function fetchEnc(url) {
    var r = await fetch(url + "?t=" + Date.now(), { cache: "no-store" });
    if (!r.ok) throw new Error("数据文件不可访问（" + r.status + "）");
    return r.json();
  }

  /* ---------------- 口令门 ---------------- */
  // 中文输入法常把数字打成全角（６６３７９８），或复制时带空格/换行；
  // 这些都会被当成不同口令，统一在这里归一化，避免「明明输对了却进不去」。
  function normPwd(v) {
    var s = String(v || "");
    s = s.replace(/[\uFF01-\uFF5E]/g, function (c) {
      return String.fromCharCode(c.charCodeAt(0) - 0xfee0);
    });
    s = s.replace(/[\u3000\u00A0]/g, " ");
    return s.replace(/^[\s]+|[\s]+$/g, "");
  }

  function builtText() {
    var b = PAYLOAD && PAYLOAD.built;
    if (!b) return "数据包：旧版本（无版本标记）";
    var d = new Date(b);
    var t = isNaN(d.getTime()) ? b : (d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate()) +
      " " + pad2(d.getHours()) + ":" + pad2(d.getMinutes()));
    return "数据包：" + t;
  }

  function pad2(n) { return (n < 10 ? "0" : "") + n; }

  function showGate(msg) {
    $("app").hidden = true;
    $("gate").hidden = false;
    $("gate-msg").textContent = msg || "";
    if ($("gate-built")) $("gate-built").textContent = PAYLOAD ? builtText() : "";
    $("gate-btn").disabled = false;
    $("gate-btn").textContent = "进入";
    var p = $("gate-pwd");
    p.value = "";
    if (window.innerWidth > 640) setTimeout(function () { p.focus(); }, 60);
  }

  async function enter(pwd, silent) {
    var d;
    try {
      d = await decrypt(pwd, PAYLOAD);
    } catch (e) {
      throw new Error("口令不正确（" + builtText() + "）。请确认用半角数字、前后不带空格");
    }
    DATA = d;
    PWD = pwd;
    if ($("gate-remember").checked || silent) {
      try { sessionStorage.setItem(SESSION_KEY, pwd); } catch (_) {}
    }
    $("gate").hidden = true;
    $("app").hidden = false;
    boot();
  }

  $("gate-form").addEventListener("submit", async function (ev) {
    ev.preventDefault();
    var pwd = normPwd($("gate-pwd").value);
    if (!pwd) { $("gate-msg").textContent = "请输入口令"; return; }
    $("gate-btn").disabled = true;
    $("gate-btn").textContent = "校验中…";
    $("gate-msg").textContent = "";
    try {
      await enter(pwd, false);
    } catch (e) {
      sessionStorage.removeItem(SESSION_KEY);
      $("gate-btn").disabled = false;
      $("gate-btn").textContent = "进入";
      $("gate-msg").textContent = e.message;
    }
  });

  $("lock").addEventListener("click", function () {
    try { sessionStorage.removeItem(SESSION_KEY); } catch (_) {}
    DATA = null; MKT = null; CHT = null; PWD = "";
    MKT_FAILED = false; CHARTS = {}; RENDERED = {};
    showGate("已锁定，请重新输入口令");
  });

  /* ---------------- 启动 ---------------- */
  async function boot() {
    var m = DATA.meta || {};
    document.title = (m.title || "稳态红利 · 实盘跟踪") + " " + m.latest_date;
    $("brand-title").textContent = (m.strategy || "稳态红利") + " · 实盘跟踪";
    $("top-meta").innerHTML =
      esc(m.latest_date || "") + "<br>更新 " + esc(m.generated_at || "") + " · " + esc(m.version || "");
    renderNav();
    switchView("overview");
  }

  function renderNav() {
    var box = $("nav");
    box.innerHTML = NAV.map(function (x) {
      return '<button data-k="' + x[0] + '">' + x[1] + "</button>";
    }).join("");
    Array.prototype.forEach.call(box.querySelectorAll("button"), function (b) {
      b.addEventListener("click", function () { switchView(b.dataset.k); });
    });
  }

  function switchView(k) {
    VIEW = k;
    Array.prototype.forEach.call(document.querySelectorAll(".view"), function (s) {
      s.hidden = s.dataset.view !== k;
    });
    Array.prototype.forEach.call($("nav").querySelectorAll("button"), function (b) {
      b.classList.toggle("on", b.dataset.k === k);
    });
    if (!RENDERED[k]) { RENDERED[k] = true; renderView(k); }
    setTimeout(resizeAll, 20);
    window.scrollTo({ top: 0, behavior: "instant" in window ? "instant" : "auto" });
  }

  function chartOf(id) {
    var el = $(id);
    if (!el) return null;
    var c = echarts.getInstanceByDom(el) || echarts.init(el);
    CHARTS[id] = c;
    return c;
  }

  function resizeAll() {
    Object.keys(CHARTS).forEach(function (k) {
      var c = CHARTS[k];
      if (c && !c.isDisposed()) { try { c.resize(); } catch (_) {} }
    });
  }

  window.addEventListener("resize", function () { setTimeout(resizeAll, 60); });

  function renderView(k) {
    if (k === "overview") { renderKpis(); renderCurve(); renderCompare(); renderOverviewRec(); renderOverviewTrades(); }
    else if (k === "positions") { renderPositions(); }
    else if (k === "signals") { renderSignals(); }
    else if (k === "market") { ensureMarket(); }
    else if (k === "monthly") { renderYearTabs(); renderMonthly(); renderMonthReport(""); }
    else if (k === "trades") { renderTradeTabs(); renderTrades(); renderDividends(); }
    else if (k === "backtest") { renderBacktest(); }
    renderFoot();
  }

  /* ---------------- 总览 ---------------- */
  function renderKpis() {
    var a = DATA.account || {};
    var m = DATA.meta || {};
    var box = [
      ["总资产", money(a.total_asset), "市值 " + money(a.market_value) + " · 现金 " + money(a.cash), "flat"],
      ["累计收益", norm(a.total_return), "同期 " + (m.benchmark || "基准") + " " + norm(a.bench_return), tone(a.total_return)],
      ["累计超额", norm(a.excess), "跑赢基准", tone(a.excess)],
      ["本月", norm(a.month_return), "基准 " + norm(a.month_bench_return) + " · 超额 " + norm(a.month_excess), tone(a.month_return)],
      ["最大回撤", dd(a.max_drawdown), "已运行 " + (a.days || 0) + " 个交易日", "flat"],
      ["累计分红", money(a.div_total), (a.div_count || 0) + " 笔（已扣税）", a.div_total > 0 ? "up" : "dim"],
    ];
    $("kpis").innerHTML = box.map(function (x) {
      return '<div class="kpi"><div class="kpi-l">' + x[0] + '</div>' +
        '<div class="kpi-v num ' + x[3] + '">' + x[1] + '</div>' +
        '<div class="kpi-s num">' + x[2] + "</div></div>";
    }).join("");
  }

  function renderCurve() {
    var c = DATA.curve || {};
    if (!c.dates || !c.dates.length) return;
    var eq = c.equity.map(function (v) { return nz(v) ? null : +(v - 100).toFixed(2); });
    var bm = (c.bench || []).map(function (v) { return nz(v) ? null : +(v - 100).toFixed(2); });
    var chart = chartOf("curve");
    if (!chart) return;
    chart.setOption({
      animationDuration: 420,
      grid: { left: 8, right: 12, top: 26, bottom: 6, containLabel: true },
      tooltip: {
        trigger: "axis", confine: true,
        valueFormatter: function (v) { return v == null ? "—" : (v > 0 ? "+" : "") + v.toFixed(2) + "%"; },
      },
      legend: { top: 0, right: 0, itemWidth: 12, itemHeight: 8, textStyle: { fontSize: 11 } },
      xAxis: {
        type: "category", data: c.dates, boundaryGap: false,
        axisLine: { lineStyle: { color: "#e6e8eb" } },
        axisLabel: { fontSize: 10, color: "#9aa0a6", formatter: function (v) { return v.slice(2, 7); } },
        axisTick: { show: false },
      },
      yAxis: {
        type: "value", scale: true,
        axisLabel: { fontSize: 10, color: "#9aa0a6", formatter: "{value}%" },
        splitLine: { lineStyle: { color: "#f0f1f3" } },
      },
      series: [
        {
          name: "策略", type: "line", data: eq, showSymbol: false, smooth: true,
          lineStyle: { width: 1.8, color: "#e5352b" },
          areaStyle: { color: "rgba(229,53,43,.06)" },
        },
        {
          name: "中证500", type: "line", data: bm, showSymbol: false, smooth: true,
          lineStyle: { width: 1.4, color: "#8b93a1" },
        },
      ],
    }, true);
  }

  function barRow(label, v, mx, cls) {
    var w = mx > 0 && !nz(v) ? Math.min(100, Math.abs(v) / mx * 100) : 0;
    return '<div class="cmp-row"><span class="cmp-l">' + label + "</span>" +
      '<span class="cmp-bar"><i class="' + cls + '" style="width:' + w.toFixed(1) + '%"></i></span>' +
      '<span class="cmp-v num ' + cls + '">' + norm(v) + "</span></div>";
  }

  function renderCompare() {
    var a = DATA.account || {};
    var mx = Math.max(Math.abs(a.month_return || 0), Math.abs(a.month_bench_return || 0), 0.001);
    $("cmp-note").textContent = "同上月末 → " + (DATA.meta.latest_date || "");
    $("cmp").innerHTML =
      barRow("策略", a.month_return, mx, "up") +
      barRow("中证500", a.month_bench_return, mx, "bm") +
      '<div class="cmp-sep"></div>' +
      barRow("月度超额", a.month_excess, mx, "gold");
  }

  function renderOverviewRec() {
    var rec = DATA.recommend || {};
    var items = rec.items || [];
    if (!items.length) {
      $("ov-rec").innerHTML = '<div class="empty">暂无推荐</div>';
      return;
    }
    $("ov-rec-note").textContent = "信号日 " + (rec.date || "");
    var out = [];
    items.forEach(function (it) {
      out.push('<div class="rec-grp"><div class="rec-grp-h">' + esc(it.name) +
        '<span class="dim">' + (it.stocks || []).length + " 只</span></div>");
      out.push('<div class="rec-list">');
      (it.stocks || []).forEach(function (s) {
        out.push('<button class="rec-item" data-code="' + esc(s.code) + '" data-name="' + esc(s.name) + '">' +
          '<span class="rec-nm">' + esc(s.name) + '</span>' +
          '<span class="rec-cd num">' + esc(s.code) + '</span>' +
          '<span class="rec-st num">' + stars(s.rating) + "</span></button>");
      });
      out.push("</div></div>");
    });
    $("ov-rec").innerHTML = out.join("");
    bindStockButtons($("ov-rec"));
  }

  function renderOverviewTrades() {
    var tr = (DATA.trades || []).slice(0, 6);
    $("ov-trade-note").textContent = "共 " + (DATA.trades || []).length + " 笔";
    if (!tr.length) {
      $("ov-trades").innerHTML = '<tbody><tr><td class="empty">暂无成交</td></tr></tbody>';
      return;
    }
    var h = "<thead><tr><th>日期</th><th>方向</th><th class='l'>名称</th><th>股数</th><th>成交价</th><th>金额</th></tr></thead><tbody>";
    tr.forEach(function (t) {
      h += "<tr><td class='num'>" + t.date + "</td><td>" + sidePill(t.side) +
        "</td><td class='l'>" + esc(t.name) + "</td><td class='num'>" + money(t.shares) +
        "</td><td class='num'>" + plain(t.price) + "</td><td class='num'>" + money(t.value) + "</td></tr>";
    });
    $("ov-trades").innerHTML = h + "</tbody>";
  }

  var sidePill = function (s) {
    var up = String(s).toUpperCase().indexOf("B") === 0 || s === "买入" || s === "BUY";
    return '<span class="pill ' + (up ? "buy" : "sell") + '">' + (up ? "买入" : "卖出") + "</span>";
  };

  /* ---------------- 持仓 ---------------- */
  function renderPositions() {
    var pos = DATA.positions || [];
    var a = DATA.account || {};
    if (!pos.length) {
      $("pos-grid").innerHTML = '<div class="empty">当前空仓</div>';
      $("ptable").innerHTML = "";
      return;
    }
    $("pos-note").textContent = pos.length + " 只 · 市值 " + money(a.market_value) +
      " · 现金 " + money(a.cash);
    $("pos-grid").innerHTML = pos.map(function (p) {
      var cls = tone(p.pnl_pct);
      return '<button class="pos-card" data-code="' + esc(p.code) + '" data-name="' + esc(p.name) + '">' +
        '<div class="pos-hd"><b>' + esc(p.name) + '</b><span class="dim num">' + esc(p.code) + "</span></div>" +
        '<div class="pos-v num ' + cls + '">' + norm(p.pnl_pct) + "</div>" +
        '<div class="pos-kv"><span>现价 ' + plain(p.cur_price) + "</span><span>成本 " + plain(p.buy_price) + "</span></div>" +
        '<div class="pos-kv"><span>浮盈 <i class="num ' + cls + '">' + money(p.pnl) + "</i></span>" +
        "<span>" + money(p.shares) + " 股</span></div></button>";
    }).join("");
    bindStockButtons($("pos-grid"));

    var h = "<thead><tr><th class='l'>名称</th><th>代码</th><th>股数</th><th>成本</th><th>现价</th>" +
      "<th>市值</th><th>浮动盈亏</th><th>收益率</th><th>占比</th><th>PE</th><th>PB</th><th>建仓日</th></tr></thead><tbody>";
    pos.forEach(function (p) {
      var cls = tone(p.pnl_pct);
      var w = a.market_value ? p.value / a.market_value : null;
      h += "<tr data-code='" + esc(p.code) + "' data-name='" + esc(p.name) + "'>" +
        "<td class='l'>" + esc(p.name) + "</td><td class='num'>" + esc(p.code) + "</td>" +
        "<td class='num'>" + money(p.shares) + "</td><td class='num'>" + plain(p.buy_price) + "</td>" +
        "<td class='num'>" + plain(p.cur_price) + "</td><td class='num'>" + money(p.value) + "</td>" +
        "<td class='num " + cls + "'>" + money(p.pnl) + "</td>" +
        "<td class='num " + cls + "'>" + norm(p.pnl_pct) + "</td>" +
        "<td class='num'>" + Math.round((w || 0) * 100) + "%</td>" +
        "<td class='num'>" + plain(p.pe) + "</td><td class='num'>" + plain(p.pb) + "</td>" +
        "<td class='num'>" + esc(p.buy_date || "") + "</td></tr>";
    });
    $("ptable").innerHTML = h + "</tbody>";
    bindStockButtons($("ptable"), "tr");
  }

  /* ---------------- 选股 ---------------- */
  function renderSignals() {
    var sigs = DATA.signals || [];
    var rec = DATA.recommend || {};
    if (!sigs.length) {
      $("sig-tabs").innerHTML = "";
      $("sig-body").innerHTML = '<div class="empty">暂无信号</div>';
      $("sig-hist").innerHTML = "";
      return;
    }
    if (!SIGDATE) SIGDATE = sigs[0].date;
    var cur = null;
    sigs.forEach(function (s) { if (s.date === SIGDATE) cur = s; });
    if (!cur) { cur = sigs[0]; SIGDATE = cur.date; }
    var items = cur.items || [];
    if (!SIGKEY || !items.some(function (i) { return i.key === SIGKEY; })) {
      SIGKEY = items.length ? items[0].key : "";
    }

    var sel = '<select id="sig-date">' + sigs.map(function (s) {
      return '<option value="' + s.date + '"' + (s.date === SIGDATE ? " selected" : "") + ">" +
        s.date + (s.date === rec.date ? "（最新）" : "") + "</option>";
    }).join("") + "</select>";
    var tabs = items.map(function (it) {
      return '<button data-k="' + esc(it.key) + '"' + (it.key === SIGKEY ? ' class="on"' : "") + ">" +
        esc(it.name) + "</button>";
    }).join("");
    $("sig-tabs").innerHTML = sel + tabs;

    var it = null;
    items.forEach(function (x) { if (x.key === SIGKEY) it = x; });
    var out = [];
    if (!it) {
      out.push('<div class="empty">该信号日该策略无选股</div>');
    } else {
      out.push('<div class="sig-note">' + esc(it.criteria || "") +
        '<span class="dim">　信号日 ' + esc(cur.date) + " · " + (it.stocks || []).length + " 只" +
        (nz(cur.avg_ret) ? "" : " · 至今等权 " + norm(cur.avg_ret)) + "</span></div>");
      out.push('<div class="sig-cards">');
      (it.stocks || []).forEach(function (s, i) {
        var cls = tone(s.ret);
        out.push('<button class="sig-card" data-code="' + esc(s.code) + '" data-name="' + esc(s.name) + '">' +
          '<div class="sig-hd"><span class="sig-no">' + (i + 1) + "</span><b>" + esc(s.name) + "</b>" +
          '<span class="dim num">' + esc(s.code) + "</span></div>" +
          '<div class="sig-mid"><span class="gold num">' + stars(s.rating) + "</span>" +
          '<span class="num ' + cls + '">' + (nz(s.ret) ? "—" : norm(s.ret) + " 至今") + "</span></div>" +
          "</button>");
      });
      out.push("</div>");

      var dims = it.stocks && it.stocks[0] ? it.stocks[0].strategy_dims || [] : [];
      var refs = it.stocks && it.stocks[0] ? it.stocks[0].reference_dims || [] : [];
      var all = dims.concat(refs);
      if (all.length) {
        out.push('<div class="tbl-wrap"><table class="tbl sig-tbl"><thead><tr><th class="l">名称</th>');
        all.forEach(function (d) { out.push("<th>" + esc(d.label) + "</th>"); });
        out.push("</tr></thead><tbody>");
        (it.stocks || []).forEach(function (s) {
          out.push("<tr><td class='l'>" + esc(s.name) + "</td>");
          var ds = (s.strategy_dims || []).concat(s.reference_dims || []);
          ds.forEach(function (d) { out.push("<td class='num'>" + esc(d.value) + "</td>"); });
          out.push("</tr>");
        });
        out.push("</tbody></table></div>");
      }
    }
    $("sig-body").innerHTML = out.join("");
    bindStockButtons($("sig-body"));

    $("sig-date").addEventListener("change", function (ev) {
      SIGDATE = ev.target.value;
      renderSignals();
    });
    Array.prototype.forEach.call($("sig-tabs").querySelectorAll("button"), function (b) {
      b.addEventListener("click", function () { SIGKEY = b.dataset.k; renderSignals(); });
    });

    var h = "<thead><tr><th>信号日</th><th>策略</th><th>只数</th><th>至今等权</th><th class='l'>当日选股</th></tr></thead><tbody>";
    sigs.forEach(function (s) {
      (s.items || []).forEach(function (it2, j) {
        var names = (it2.stocks || []).map(function (x) { return x.name; }).join("、");
        h += "<tr data-date='" + s.date + "'>" +
          (j === 0 ? "<td class='num' rowspan='" + s.items.length + "'>" + s.date + "</td>" : "") +
          "<td>" + esc(it2.name) + "</td><td class='num'>" + (it2.stocks || []).length + "</td>" +
          "<td class='num " + tone(s.avg_ret) + "'>" + norm(s.avg_ret) + "</td>" +
          "<td class='l dim'>" + esc(names) + "</td></tr>";
      });
    });
    $("sig-hist").innerHTML = h + "</tbody>";
    Array.prototype.forEach.call($("sig-hist").querySelectorAll("tbody tr"), function (tr) {
      tr.addEventListener("click", function () {
        SIGDATE = tr.dataset.date; renderSignals();
        window.scrollTo({ top: 0, behavior: "smooth" });
      });
    });
  }

  /* ---------------- 行情 ---------------- */
  async function loadMarket() {
    if (MKT) return MKT;
    if (MKT_LOADING) return null;
    if (MKT_FAILED) return null;
    MKT_LOADING = true;
    try {
      MKT = await decrypt(PWD, await fetchEnc(MKT_URL));
    } catch (e) {
      MKT_FAILED = true;
      MKT = null;
    } finally {
      MKT_LOADING = false;
    }
    return MKT;
  }

  async function ensureMarket() {
    if (!MKT) {
      $("mk-note").textContent = "加载中…";
      await loadMarket();
    }
    if (!MKT) {
      $("mk-note").textContent = "行情数据加载失败";
      return;
    }
    renderMarket();
  }

  function mkIndex() {
    if (!MKT || MKT._idx) return MKT && MKT._idx;
    var idx = {};
    MKT.rows.forEach(function (r) { idx[r[0]] = r; });
    MKT._idx = idx;
    return idx;
  }

  function marketRows() {
    if (!MKT) return [];
    var rows = MKT.rows.slice();
    var q = MK_Q.trim().toLowerCase();
    if (q) {
      rows = rows.filter(function (r) {
        return String(r[0]).indexOf(q) >= 0 || String(r[1]).toLowerCase().indexOf(q) >= 0;
      });
    }
    var s = MK_SORT;
    var key = { mcap: [8, -1], pctd: [3, -1], pctu: [3, 1], dy: [6, -1], pe: [4, 1], pb: [5, 1], roe: [7, -1] }[s];
    rows.sort(function (a, b) {
      var va = a[key[0]], vb = b[key[0]];
      if (va == null) return 1;
      if (vb == null) return -1;
      return (va - vb) * key[1];
    });
    return rows;
  }

  function renderMarket() {
    if (!MKT) return;
    $("mk-note").textContent = MKT.date + " · " + MKT.rows.length + " 只（不含 ST/退市）";
    var rows = marketRows();
    var shown = rows.slice(0, MK_LIMIT);
    var pos = {};
    (DATA.positions || []).forEach(function (p) { pos[p.code] = true; });
    var h = "<thead><tr><th class='l'>名称</th><th>代码</th><th>最新价</th><th>涨跌幅</th>" +
      "<th>PE</th><th>PB</th><th>股息率</th><th>ROE</th><th>市值(亿)</th></tr></thead><tbody>";
    if (!shown.length) {
      h += "<tr><td class='empty' colspan='9'>没有匹配的股票</td></tr>";
    }
    shown.forEach(function (r) {
      var cls = tone(r[3]);
      h += "<tr data-code='" + esc(r[0]) + "' data-name='" + esc(r[1]) + "'>" +
        "<td class='l'>" + esc(r[1]) + (pos[r[0]] ? ' <span class="pill blue">持仓</span>' : "") + "</td>" +
        "<td class='num'>" + esc(r[0]) + "</td>" +
        "<td class='num'>" + plain(r[2]) + "</td>" +
        "<td class='num " + cls + "'>" + norm(r[3]) + "</td>" +
        "<td class='num'>" + plain(r[4]) + "</td>" +
        "<td class='num'>" + plain(r[5]) + "</td>" +
        "<td class='num'>" + pctn(r[6]) + "</td>" +
        "<td class='num'>" + pctn(r[7]) + "</td>" +
        "<td class='num'>" + money(r[8]) + "</td></tr>";
    });
    $("mktable").innerHTML = h + "</tbody>";
    $("mk-more").hidden = rows.length <= MK_LIMIT;
    $("mk-more").textContent = "加载更多（" + rows.length + " 只中已显示 " + shown.length + "）";
    bindStockButtons($("mktable"), "tr");
  }

  $("mk-q").addEventListener("input", function (ev) {
    MK_Q = ev.target.value; MK_LIMIT = 80; renderMarket();
  });
  $("mk-sort").addEventListener("change", function (ev) {
    MK_SORT = ev.target.value; MK_LIMIT = 80; renderMarket();
  });
  $("mk-more").addEventListener("click", function () {
    MK_LIMIT += 120; renderMarket();
  });

  /* ---------------- 月度 ---------------- */
  function yearsOf() {
    var ys = [];
    (DATA.months || []).forEach(function (m) {
      var y = m.month.slice(0, 4);
      if (ys.indexOf(y) < 0) ys.push(y);
    });
    return ys.sort();
  }

  function renderYearTabs() {
    var ys = yearsOf();
    var box = ['<button data-y="全部"' + (YEAR === "全部" ? ' class="on"' : "") + ">全部</button>"];
    ys.forEach(function (y) {
      box.push('<button data-y="' + y + '"' + (YEAR === y ? ' class="on"' : "") + ">" + y + "</button>");
    });
    $("year-tabs").innerHTML = box.join("");
    Array.prototype.forEach.call($("year-tabs").querySelectorAll("button"), function (b) {
      b.addEventListener("click", function () {
        YEAR = b.dataset.y; renderYearTabs(); renderMonthly();
      });
    });
  }

  function monthsOf() {
    var ms = (DATA.months || []).slice();
    if (YEAR !== "全部") ms = ms.filter(function (m) { return m.month.slice(0, 4) === YEAR; });
    return ms;
  }

  function renderMonthly() {
    var ms = monthsOf();
    var chart = chartOf("mchart");
    if (chart) {
      chart.setOption({
        animationDuration: 360,
        grid: { left: 8, right: 12, top: 26, bottom: 6, containLabel: true },
        tooltip: {
          trigger: "axis", confine: true,
          valueFormatter: function (v) { return v == null ? "—" : (v > 0 ? "+" : "") + Number(v).toFixed(2) + "%"; },
        },
        legend: { top: 0, right: 0, itemWidth: 12, itemHeight: 8, textStyle: { fontSize: 11 } },
        xAxis: {
          type: "category", data: ms.map(function (m) { return m.month.slice(2); }),
          axisLine: { lineStyle: { color: "#e6e8eb" } },
          axisLabel: { fontSize: 10, color: "#9aa0a6" }, axisTick: { show: false },
        },
        yAxis: {
          type: "value",
          axisLabel: { fontSize: 10, color: "#9aa0a6", formatter: "{value}%" },
          splitLine: { lineStyle: { color: "#f0f1f3" } },
        },
        series: [
          {
            name: "策略", type: "bar", barMaxWidth: 22,
            data: ms.map(function (m) {
              return { value: m.ret * 100, itemStyle: { color: m.ret >= 0 ? "#e5352b" : "#12a05c" } };
            }),
            label: {
              show: ms.length <= 14, position: "top", fontSize: 9, color: "#5f666e",
              formatter: function (p) { return p.value.toFixed(1); },
            },
          },
          {
            name: "中证500", type: "line", showSymbol: false, smooth: true,
            data: ms.map(function (m) { return nz(m.bench_ret) ? null : m.bench_ret * 100; }),
            lineStyle: { width: 1.4, color: "#8b93a1" },
          },
          {
            name: "超额", type: "line", showSymbol: false, smooth: true,
            data: ms.map(function (m) { return nz(m.excess) ? null : m.excess * 100; }),
            lineStyle: { width: 1.4, color: "#c08a2e", type: "dashed" },
          },
        ],
      }, true);
    }

    var h = "<thead><tr><th>月份</th><th class='l'>执行</th><th>本月收益</th><th>中证500</th>" +
      "<th>本月超额</th><th>月内回撤</th><th>调仓日</th><th>成交</th><th>分红</th>" +
      "<th>期末净值</th><th>累计</th></tr></thead><tbody>";
    if (!ms.length) h += "<tr><td colspan='11' class='empty'>暂无数据</td></tr>";
    ms.slice().reverse().forEach(function (m) {
      h += "<tr data-m='" + m.month + "'>" +
        "<td class='num'>" + m.label + "</td>" +
        "<td class='l'>" + esc(m.action || "") + "</td>" +
        "<td class='num " + tone(m.ret) + "'>" + norm(m.ret) + "</td>" +
        "<td class='num'>" + norm(m.bench_ret) + "</td>" +
        "<td class='num " + tone(m.excess) + "'>" + norm(m.excess) + "</td>" +
        "<td class='num'>" + dd(m.mdd) + "</td>" +
        "<td class='num'>" + esc((m.rebalance_dates || []).join(" ")) + "</td>" +
        "<td class='num'>" + (m.trade_count || 0) + "</td>" +
        "<td class='num'>" + (m.div_amount ? money(m.div_amount) : "—") + "</td>" +
        "<td class='num'>" + money(m.end_equity) + "</td>" +
        "<td class='num " + tone(m.cum_ret) + "'>" + norm(m.cum_ret) + "</td></tr>";
    });
    $("mtable").innerHTML = h + "</tbody>";
    Array.prototype.forEach.call($("mtable").querySelectorAll("tbody tr"), function (tr) {
      if (!tr.dataset.m) return;
      tr.addEventListener("click", function () {
        Array.prototype.forEach.call($("mtable").querySelectorAll("tbody tr"), function (x) {
          x.classList.toggle("sel", x === tr);
        });
        renderMonthReport(tr.dataset.m);
        $("mreport-card").scrollIntoView({ behavior: "smooth", block: "nearest" });
      });
    });
  }

  function renderMonthReport(ym) {
    var card = $("mreport-card");
    if (!ym) { card.hidden = true; return; }
    var m = null;
    (DATA.months || []).forEach(function (x) { if (x.month === ym) m = x; });
    if (!m) { card.hidden = true; return; }
    card.hidden = false;
    $("mreport-hd").innerHTML = m.label + ' 执行报表<span class="hd-note">' +
      m.base_date + " → " + m.end_date + "</span>";

    var out = ['<div class="rep-metrics">'];
    var cells = [
      ["期初净值", money(m.start_equity)],
      ["期末净值", money(m.end_equity)],
      ["本月收益", norm(m.ret)],
      ["中证500", norm(m.bench_ret)],
      ["本月超额", norm(m.excess)],
      ["月内回撤", dd(m.mdd)],
    ];
    cells.forEach(function (c, i) {
      var cls = i === 2 ? tone(m.ret) : i === 4 ? tone(m.excess) : "flat";
      out.push('<div class="kpi"><div class="kpi-l">' + c[0] + '</div><div class="kpi-v num ' +
        cls + '">' + c[1] + "</div></div>");
    });
    out.push("</div>");

    if ((m.trades || []).length) {
      out.push('<div class="rep-sub"><b>成交明细</b><span class="dim">' + m.trades.length + " 笔</span></div>");
      out.push('<div class="tbl-wrap"><table class="tbl"><thead><tr><th>日期</th><th>方向</th>' +
        "<th class='l'>名称</th><th>代码</th><th>股数</th><th>成交价</th><th>金额</th></tr></thead><tbody>");
      m.trades.forEach(function (t) {
        out.push("<tr><td class='num'>" + t.date + "</td><td>" + sidePill(t.side) +
          "</td><td class='l'>" + esc(t.name) + "</td><td class='num'>" + esc(t.code || "") +
          "</td><td class='num'>" + money(t.shares) + "</td><td class='num'>" + plain(t.price) +
          "</td><td class='num'>" + money(t.value) + "</td></tr>");
      });
      out.push("</tbody></table></div>");
    } else {
      out.push('<div class="rep-sub"><b>成交明细</b></div><div class="rep-empty">本月持仓保持不变，无成交</div>');
    }

    if ((m.dividends || []).length) {
      out.push('<div class="rep-sub"><b>分红入账</b><span class="dim">合计 ' + money(m.div_amount) + "</span></div>");
      out.push('<div class="tbl-wrap"><table class="tbl"><thead><tr><th>日期</th><th class="l">名称</th>' +
        "<th>每股</th><th>实收</th></tr></thead><tbody>");
      m.dividends.forEach(function (d) {
        out.push("<tr><td class='num'>" + d.date + "</td><td class='l'>" + esc(d.name) +
          "</td><td class='num'>" + plain(d.per_share, 3) + "</td><td class='num up'>" +
          money(d.amount) + "</td></tr>");
      });
      out.push("</tbody></table></div>");
    }

    if ((m.skipped || []).length) {
      out.push('<div class="rep-sub"><b>未成交</b></div><div class="tbl-wrap"><table class="tbl"><thead><tr>' +
        "<th>日期</th><th class='l'>名称</th><th>方向</th><th class='l'>原因</th></tr></thead><tbody>");
      m.skipped.forEach(function (s) {
        out.push("<tr><td class='num'>" + (s.date || "") + "</td><td class='l'>" + esc(s.name || "") +
          "</td><td>" + esc(s.side || s.reason || "") + "</td><td class='l dim'>" + esc(s.reason || s.note || "") + "</td></tr>");
      });
      out.push("</tbody></table></div>");
    }
    $("mreport").innerHTML = out.join("");
  }

  /* ---------------- 成交 ---------------- */
  function renderTradeTabs() {
    var opts = [["all", "全部"], ["buy", "买入"], ["sell", "卖出"]];
    $("tr-tabs").innerHTML = opts.map(function (o) {
      return '<button data-k="' + o[0] + '"' + (TRF === o[0] ? ' class="on"' : "") + ">" + o[1] + "</button>";
    }).join("");
    Array.prototype.forEach.call($("tr-tabs").querySelectorAll("button"), function (b) {
      b.addEventListener("click", function () { TRF = b.dataset.k; renderTradeTabs(); renderTrades(); });
    });
  }

  function renderTrades() {
    var rows = (DATA.trades || []).filter(function (t) {
      if (TRF === "all") return true;
      var up = String(t.side).toUpperCase().indexOf("B") === 0;
      return TRF === "buy" ? up : !up;
    });
    var h = "<thead><tr><th>日期</th><th>方向</th><th class='l'>名称</th><th>代码</th>" +
      "<th>股数</th><th>成交价</th><th>金额</th><th>来源</th></tr></thead><tbody>";
    if (!rows.length) h += "<tr><td colspan='8' class='empty'>暂无成交</td></tr>";
    rows.forEach(function (t) {
      h += "<tr><td class='num'>" + t.date + "</td><td>" + sidePill(t.side) +
        "</td><td class='l'>" + esc(t.name) + "</td><td class='num'>" + esc(t.code || "") +
        "</td><td class='num'>" + money(t.shares) + "</td><td class='num'>" + plain(t.price) +
        "</td><td class='num'>" + money(t.value) + "</td><td class='dim'>" +
        (t.src === "realtime" ? "盘中成交" : "收盘成交") + "</td></tr>";
    });
    $("ttable").innerHTML = h + "</tbody>";
  }

  function renderDividends() {
    var ds = DATA.dividends || [];
    var a = DATA.account || {};
    if (!ds.length) { $("divcard").hidden = true; return; }
    $("divcard").hidden = false;
    $("div-note").textContent = "累计 " + money(a.div_total) + " · " + ds.length + " 笔";
    var h = "<thead><tr><th>除权日</th><th class='l'>名称</th><th>代码</th><th>每股派息</th>" +
      "<th>扣税</th><th>实收</th></tr></thead><tbody>";
    ds.forEach(function (d) {
      h += "<tr><td class='num'>" + d.date + "</td><td class='l'>" + esc(d.name) +
        "</td><td class='num'>" + esc(d.code || "") + "</td><td class='num'>" +
        plain(d.per_share, 3) + "</td><td class='num dim'>" + plain(d.tax) +
        "</td><td class='num up'>" + money(d.amount) + "</td></tr>";
    });
    $("dtable").innerHTML = h + "</tbody>";
  }

  /* ---------------- 回测 ---------------- */
  function renderBacktest() {
    var bt = DATA.backtest || {};
    if (!bt.metrics) {
      $("bt-kpis").innerHTML = '<div class="empty">回测数据尚未生成</div>';
      return;
    }
    $("bt-note").textContent = (bt.meta.range || "") + " · " + bt.meta.strategy + " · n=" + bt.meta.n +
      " · " + (bt.meta.freq === "monthly" ? "月度" : bt.meta.freq) + "调仓 · 基准 " + bt.meta.benchmark;
    $("bt-kpis").innerHTML = bt.metrics.map(function (m) {
      var v = String(m[1] == null ? "—" : m[1]);
      var cls = /^-/.test(v) ? "down" : /^\+?[0-9.]+%/.test(v) && !/^0/.test(v) ? "up" : "flat";
      if (m[0] === "最大回撤") cls = "down";
      return '<div class="kpi"><div class="kpi-l">' + m[0] + '</div><div class="kpi-v num ' +
        cls + '">' + esc(v) + "</div></div>";
    }).join("");

    var c = bt.curve || {};
    var chart = chartOf("btchart");
    if (chart && c.dates) {
      var eq = c.equity.map(function (v) { return nz(v) ? null : +(v - 100).toFixed(2); });
      var bm = (c.bench || []).map(function (v) { return nz(v) ? null : +(v - 100).toFixed(2); });
      chart.setOption({
        animationDuration: 420,
        grid: [
          { left: 8, right: 12, top: 30, height: "52%", containLabel: true },
          { left: 8, right: 12, top: "68%", bottom: 4, containLabel: true },
        ],
        tooltip: { trigger: "axis", confine: true },
        legend: { top: 0, right: 0, itemWidth: 12, itemHeight: 8, textStyle: { fontSize: 11 } },
        axisPointer: { link: [{ xAxisIndex: "all" }] },
        xAxis: [
          {
            type: "category", data: c.dates, boundaryGap: false,
            axisLabel: { fontSize: 9, color: "#9aa0a6", formatter: function (v) { return v.slice(2, 7); } },
            axisTick: { show: false }, axisLine: { lineStyle: { color: "#e6e8eb" } },
          },
          {
            type: "category", data: c.dates, boundaryGap: false, gridIndex: 1,
            axisLabel: { show: false }, axisTick: { show: false },
            axisLine: { lineStyle: { color: "#e6e8eb" } },
          },
        ],
        yAxis: [
          {
            type: "value", name: "累计收益%", nameTextStyle: { fontSize: 10, color: "#9aa0a6" },
            axisLabel: { fontSize: 9, color: "#9aa0a6", formatter: "{value}%" },
            splitLine: { lineStyle: { color: "#f0f1f3" } },
          },
          {
            type: "value", gridIndex: 1, name: "回撤%", nameTextStyle: { fontSize: 10, color: "#9aa0a6" },
            axisLabel: { fontSize: 9, color: "#9aa0a6", formatter: "{value}%" },
            splitLine: { show: false }, max: 0,
          },
        ],
        series: [
          {
            name: "策略", type: "line", data: eq, showSymbol: false, smooth: true,
            lineStyle: { width: 1.6, color: "#e5352b" },
          },
          {
            name: "基准", type: "line", data: bm, showSymbol: false, smooth: true,
            lineStyle: { width: 1.2, color: "#8b93a1" },
          },
          {
            name: "回撤", type: "line", xAxisIndex: 1, yAxisIndex: 1,
            data: (c.dd || []).map(function (v) { return nz(v) ? null : v; }),
            showSymbol: false, lineStyle: { width: 0 },
            areaStyle: { color: "rgba(18,160,92,.16)" },
          },
        ],
      }, true);
    }

    var yc = chartOf("btyear");
    if (yc && bt.yearly) {
      yc.setOption({
        grid: { left: 8, right: 12, top: 20, bottom: 6, containLabel: true },
        tooltip: {
          trigger: "axis", confine: true,
          valueFormatter: function (v) { return (v > 0 ? "+" : "") + Number(v).toFixed(2) + "%"; },
        },
        xAxis: {
          type: "category", data: bt.yearly.map(function (y) { return y.year; }),
          axisLabel: { fontSize: 10, color: "#9aa0a6" }, axisTick: { show: false },
          axisLine: { lineStyle: { color: "#e6e8eb" } },
        },
        yAxis: {
          type: "value",
          axisLabel: { fontSize: 10, color: "#9aa0a6", formatter: "{value}%" },
          splitLine: { lineStyle: { color: "#f0f1f3" } },
        },
        series: [{
          type: "bar", barMaxWidth: 30,
          data: bt.yearly.map(function (y) {
            return { value: +(y.ret * 100).toFixed(2), itemStyle: { color: y.ret >= 0 ? "#e5352b" : "#12a05c" } };
          }),
          label: {
            show: true, position: "top", fontSize: 9, color: "#5f666e",
            formatter: function (p) { return p.value.toFixed(1); },
          },
        }],
      }, true);
    }
  }

  /* ---------------- 个股弹层 ---------------- */
  function bindStockButtons(root, sel) {
    var q = sel || "button, tbody tr";
    Array.prototype.forEach.call(root.querySelectorAll(q), function (el) {
      if (!el.dataset || !el.dataset.code) return;
      el.addEventListener("click", function () { openStock(el.dataset.code, el.dataset.name); });
    });
  }

  function findMarketRow(code) {
    var idx = mkIndex();
    return idx ? idx[code] : null;
  }

  async function ensureCharts() {
    if (CHT) return CHT;
    if (CHT_LOADING) return null;
    CHT_LOADING = true;
    try {
      CHT = await decrypt(PWD, await fetchEnc(CHT_URL));
    } catch (e) {
      CHT = null;
    } finally {
      CHT_LOADING = false;
    }
    return CHT;
  }

  function paintStock(code, q, qdates) {
    var chartEl = $("md-chart");
    if (!q || !q.c || !q.c.length || !qdates || !qdates.length) {
      chartEl.hidden = true;
      if (CHARTS["md-chart"] && !CHARTS["md-chart"].isDisposed()) CHARTS["md-chart"].clear();
      return;
    }
    chartEl.hidden = false;
    var chart = chartOf("md-chart");
    var first = null, last = null;
    for (var i = 0; i < q.c.length; i++) { if (!nz(q.c[i])) { first = q.c[i]; break; } }
    for (var j = q.c.length - 1; j >= 0; j--) { if (!nz(q.c[j])) { last = q.c[j]; break; } }
    var span = first && last ? last / first - 1 : null;
    chart.setOption({
      animationDuration: 300,
      title: {
        text: (nz(span) ? "" : (span > 0 ? "+" : "") + (span * 100).toFixed(2) + "%　近 " +
          qdates.length + " 个交易日"),
        left: 0, top: 0,
        textStyle: { fontSize: 12, fontWeight: 600, color: span >= 0 ? "#e5352b" : "#12a05c" },
      },
      grid: { left: 6, right: 10, top: 28, bottom: 4, containLabel: true },
      tooltip: {
        trigger: "axis", confine: true,
        formatter: function (ps) {
          var pt = ps[0];
          var chg = q.p ? q.p[pt.dataIndex] : null;
          return pt.axisValue + "<br>收盘 " + plain(pt.value) +
            (nz(chg) ? "" : "（" + norm(chg) + "）");
        },
      },
      xAxis: {
        type: "category", data: qdates, boundaryGap: false,
        axisLabel: { fontSize: 9, color: "#9aa0a6", formatter: function (v) { return v.slice(2, 7); } },
        axisTick: { show: false }, axisLine: { lineStyle: { color: "#e6e8eb" } },
      },
      yAxis: {
        type: "value", scale: true,
        axisLabel: { fontSize: 9, color: "#9aa0a6" },
        splitLine: { lineStyle: { color: "#f0f1f3" } },
      },
      series: [{
        type: "line", data: q.c, showSymbol: false, smooth: true,
        lineStyle: { width: 1.5, color: span >= 0 ? "#e5352b" : "#12a05c" },
        areaStyle: { color: span >= 0 ? "rgba(229,53,43,.07)" : "rgba(18,160,92,.07)" },
      }],
    }, true);
    setTimeout(function () { if (!chart.isDisposed()) chart.resize(); }, 30);
  }

  function paintInfo(code, row, p) {
    var info = [];
    if (row) {
      info.push(["最新价", plain(row[2]), ""]);
      info.push(["涨跌幅", norm(row[3]), tone(row[3])]);
      info.push(["PE(TTM)", plain(row[4]), ""]);
      info.push(["PB", plain(row[5]), ""]);
      info.push(["股息率", pctn(row[6]), ""]);
      info.push(["ROE", pctn(row[7]), ""]);
      info.push(["总市值", nz(row[8]) ? "—" : money(row[8]) + " 亿", ""]);
    }
    if (p) {
      info.push(["持仓", money(p.shares) + " 股", ""]);
      info.push(["成本价", plain(p.buy_price), ""]);
      info.push(["浮动盈亏", money(p.pnl) + "（" + norm(p.pnl_pct) + "）", tone(p.pnl_pct)]);
    }
    $("md-info").innerHTML = info.length
      ? '<div class="md-grid">' + info.map(function (x) {
        return '<div class="md-cell"><span>' + x[0] + '</span><b class="num ' + x[2] + '">' + x[1] + "</b></div>";
      }).join("") + "</div>"
      : "";
  }

  function paintTrades(code) {
    var mine = (DATA.trades || []).filter(function (t) { return t.code === code; }).slice(0, 8);
    if (!mine.length) { $("md-trades").innerHTML = ""; return; }
    var h = '<div class="rep-sub"><b>该股成交</b></div><div class="tbl-wrap"><table class="tbl">' +
      "<thead><tr><th>日期</th><th>方向</th><th>股数</th><th>成交价</th><th>金额</th></tr></thead><tbody>";
    mine.forEach(function (t) {
      h += "<tr><td class='num'>" + t.date + "</td><td>" + sidePill(t.side) +
        "</td><td class='num'>" + money(t.shares) + "</td><td class='num'>" + plain(t.price) +
        "</td><td class='num'>" + money(t.value) + "</td></tr>";
    });
    $("md-trades").innerHTML = h + "</tbody></table></div>";
  }

  function stillOpen(code) { return $("md-code").textContent === code; }

  async function openStock(code, name) {
    $("md-name").textContent = name || code;
    $("md-code").textContent = code;
    $("modal").hidden = false;
    document.body.style.overflow = "hidden";

    var p = null;
    (DATA.positions || []).forEach(function (x) { if (x.code === code) p = x; });
    var row = findMarketRow(code);
    paintInfo(code, row, p);
    paintTrades(code);

    var qd = DATA.quotes || {};
    var q = qd.quotes ? qd.quotes[code] : null;
    if (q) {
      paintStock(code, q, qd.dates);
    } else {
      paintStock(code, null, null);
      var cht = await ensureCharts();
      if (stillOpen(code) && cht) {
        paintStock(code, { c: (cht.q || {})[code], p: null }, cht.dates);
      }
    }

    if (!row) {
      var mm = await loadMarket();
      if (stillOpen(code) && mm) {
        paintInfo(code, (mm._idx || {})[code], p);
      }
    }
  }

  function closeStock() {
    $("modal").hidden = true;
    document.body.style.overflow = "";
  }

  $("modal-x").addEventListener("click", closeStock);
  $("modal-mask").addEventListener("click", closeStock);
  document.addEventListener("keydown", function (e) { if (e.key === "Escape") closeStock(); });

  /* ---------------- 页脚 ---------------- */
  function renderFoot() {
    var m = DATA.meta || {};
    $("foot").innerHTML = (m.strategy || "稳态红利") + " · 实盘模拟（非真实资金）　|　数据截止 " +
      esc(m.latest_date || "") + "　|　生成于 " + esc(m.generated_at || "") +
      "　|　" + esc(m.version || "") + "<br>仅供研究记录，不构成投资建议";
  }

  /* ---------------- 初始化 ---------------- */
  async function init() {
    try {
      PAYLOAD = await fetchEnc(CORE_URL);
    } catch (e) {
      showGate("数据加载失败：" + e.message);
      return;
    }
    var saved = "";
    try { saved = normPwd(sessionStorage.getItem(SESSION_KEY) || ""); } catch (_) {}
    if (saved) {
      try { await enter(saved, true); return; }
      catch (e) { try { sessionStorage.removeItem(SESSION_KEY); } catch (_) {} }
    }
    showGate("");  }

  init();
})();
