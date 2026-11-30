/* 稳态红利 · 公网只读看板
 * 数据文件 data/snapshot.enc.json 为 AES-256-GCM 密文，口令不进仓库、不外传。
 * 无依赖（ECharts 已本地内置），无后端，纯静态。
 */
(function () {
  "use strict";

  var DATA_URL = "./data/snapshot.enc.json";
  var SESSION_KEY = "ashare.public.pwd.v1";
  var PAYLOAD = null;
  var DATA = null;
  var YEAR = "全部";
  var ACTIVE = "";

  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  };
  var nz = function (v) { return v == null || !isFinite(v); };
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
    var plain = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: b64(payload.iv) }, key, buf);
    return JSON.parse(new TextDecoder().decode(plain));
  }

  /* ---------------- 口令门 ---------------- */
  function showGate(msg) {
    $("app").hidden = true;
    $("gate").hidden = false;
    $("gate-msg").textContent = msg || "";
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
      throw new Error(silent ? "saved" : "口令不正确");
    }
    DATA = d;
    if ($("gate-remember").checked || silent) {
      try { sessionStorage.setItem(SESSION_KEY, pwd); } catch (_) {}
    }
    $("gate").hidden = true;
    $("app").hidden = false;
    render();
  }

  $("gate-form").addEventListener("submit", async function (ev) {
    ev.preventDefault();
    var pwd = $("gate-pwd").value;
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
      $("gate-msg").textContent = e.message === "saved" ? "口令不正确" : e.message;
    }
  });

  $("lock").addEventListener("click", function () {
    try { sessionStorage.removeItem(SESSION_KEY); } catch (_) {}
    DATA = null;
    showGate("已锁定，请重新输入口令");
  });

  /* ---------------- 渲染 ---------------- */
  function render() {
    var m = DATA.meta || {};
    document.title = m.title || "稳态红利 · 实盘模拟跟踪";
    $("brand-title").textContent = m.title || "稳态红利 · 实盘模拟跟踪";
    $("top-meta").innerHTML =
      "行情截至 <b>" + esc(m.latest_date) + "</b><br>数据更新 " + esc(m.generated_at);

    renderKpis();
    renderCurve();
    var months = DATA.months || [];
    YEAR = months.length ? months[months.length - 1].month.slice(0, 4) : "全部";
    ACTIVE = months.length ? months[months.length - 1].month : "";
    renderYearTabs();
    renderMonthly();
    renderMonthReport(ACTIVE);
    renderPositions();
    renderTrades();
    renderDividends();
    renderFoot();
  }

  function renderKpis() {
    var a = DATA.account || {};
    var bm = (DATA.meta || {}).benchmark || "中证500";
    var box = $("kpis");
    var items = [
      { l: "总资产", v: "¥" + money(a.total_asset), s: "初始 " + money((DATA.meta || {}).initial_capital), c: "flat" },
      { l: "累计收益", v: norm(a.total_return), s: "已运行 " + (a.days || 0) + " 个交易日", c: tone(a.total_return) },
      { l: "同期" + bm, v: norm(a.bench_return), s: "建仓 " + ((DATA.meta || {}).entry_date || "—"), c: tone(a.bench_return) },
      { l: "累计超额", v: norm(a.excess), s: "跑赢基准", c: tone(a.excess) },
      { l: "本月收益", v: norm(a.month_return), s: bm + " " + norm(a.month_bench_return) + "　超额 " + norm(a.month_excess), c: tone(a.month_return) },
      { l: "最大回撤", v: dd(a.max_drawdown), s: "现金 " + money(a.cash) + "　持仓 " + money(a.market_value), c: "flat" },
    ];
    box.innerHTML = items.map(function (it) {
      return '<div class="kpi"><div class="kpi-l">' + esc(it.l) + "</div>" +
        '<div class="kpi-v num ' + it.c + '">' + esc(it.v) + "</div>" +
        (it.s ? '<div class="kpi-s num">' + esc(it.s) + "</div>" : "") + "</div>";
    }).join("");
  }

  function renderCurve() {
    var c = DATA.curve || {};
    var dates = c.dates || [];
    if (!dates.length) { $("curve").innerHTML = '<div class="empty">暂无净值数据</div>'; return; }
    var eq = (c.equity || []).map(function (v) { return v == null ? null : +(v - 100).toFixed(2); });
    var bm = (c.bench || []).map(function (v) { return v == null ? null : +(v - 100).toFixed(2); });
    var bmName = (DATA.meta || {}).benchmark || "中证500";
    var chart = echarts.getInstanceByDom($("curve")) || echarts.init($("curve"));
    chart.setOption({
      grid: { left: 8, right: 12, top: 30, bottom: 6, containLabel: true },
      legend: { top: 0, right: 0, itemWidth: 9, itemHeight: 9, textStyle: { color: "#666c73", fontSize: 11 } },
      tooltip: {
        trigger: "axis", confine: true,
        backgroundColor: "rgba(255,255,255,.98)", borderColor: "#e6e8eb",
        textStyle: { color: "#22262b", fontSize: 12 },
        valueFormatter: function (v) { return norm(v / 100); },
      },
      xAxis: {
        type: "category", data: dates, boundaryGap: false,
        axisLine: { lineStyle: { color: "#d8dce1" } }, axisTick: { show: false },
        axisLabel: {
          color: "#9aa0a6", fontSize: 11, hideOverlap: true,
          formatter: function (v) { return String(v).slice(5); },
        },
      },
      yAxis: {
        type: "value", axisLine: { show: false }, axisTick: { show: false },
        axisLabel: { color: "#9aa0a6", fontSize: 11, formatter: "{value}%" },
        splitLine: { lineStyle: { color: "#eef0f2", type: "dashed" } },
      },
      series: [
        {
          name: "策略", type: "line", data: eq, showSymbol: false, smooth: false,
          lineStyle: { width: 1.8, color: "#e5352b" }, itemStyle: { color: "#e5352b" },
          areaStyle: {
            color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
              { offset: 0, color: "rgba(229,53,43,.16)" },
              { offset: 1, color: "rgba(229,53,43,0)" },
            ]),
          },
        },
        {
          name: bmName, type: "line", data: bm, showSymbol: false,
          lineStyle: { width: 1.4, color: "#9ca3af" }, itemStyle: { color: "#9ca3af" },
        },
      ],
    });
    window.addEventListener("resize", function () { chart.resize(); });
  }

  function renderYearTabs() {
    var years = (DATA.years || []).slice().reverse();
    var box = $("year-tabs");
    box.innerHTML = ["全部"].concat(years).map(function (y) {
      return '<button data-y="' + esc(y) + '" class="' + (YEAR === y ? "on" : "") + '">' + esc(y) + "</button>";
    }).join("");
    box.querySelectorAll("button").forEach(function (b) {
      b.addEventListener("click", function () {
        YEAR = b.getAttribute("data-y");
        renderYearTabs();
        renderMonthly();
      });
    });
  }

  function monthsOf() {
    var ms = DATA.months || [];
    return YEAR === "全部" ? ms : ms.filter(function (m) { return m.month.indexOf(YEAR) === 0; });
  }

  function renderMonthly() {
    var ms = monthsOf();
    var bmName = (DATA.meta || {}).benchmark || "中证500";

    // 图
    var chart = echarts.getInstanceByDom($("mchart")) || echarts.init($("mchart"));
    var labels = ms.map(function (m) { return Number(m.month.slice(5)) + "月"; });
    chart.setOption({
      grid: { left: 8, right: 12, top: 30, bottom: 6, containLabel: true },
      legend: {
        top: 0, right: 0, itemWidth: 9, itemHeight: 9, itemGap: 14,
        textStyle: { color: "#666c73", fontSize: 11 },
        data: ["策略", bmName, "超额"],
      },
      tooltip: {
        trigger: "axis", confine: true,
        backgroundColor: "rgba(255,255,255,.98)", borderColor: "#e6e8eb",
        textStyle: { color: "#22262b", fontSize: 12 },
        valueFormatter: function (v) { return v == null ? "—" : norm(v / 100); },
      },
      xAxis: {
        type: "category", data: labels, axisLine: { lineStyle: { color: "#d8dce1" } },
        axisTick: { show: false }, axisLabel: { color: "#9aa0a6", fontSize: 11 },
      },
      yAxis: {
        type: "value", axisLine: { show: false }, axisTick: { show: false },
        axisLabel: { color: "#9aa0a6", fontSize: 11, formatter: "{value}%" },
        splitLine: { lineStyle: { color: "#eef0f2", type: "dashed" } },
      },
      series: [
        {
          name: "策略", type: "bar", barWidth: "42%",
          data: ms.map(function (m) {
            return {
              value: +(m.ret * 100).toFixed(2),
              itemStyle: { color: m.ret >= 0 ? "#e5352b" : "#12a05c" },
            };
          }),
          label: {
            show: true, position: "top", fontSize: 9.5, color: "#666c73",
            formatter: function (p) { return (p.value >= 0 ? "+" : "") + p.value; },
          },
        },
        {
          name: bmName, type: "line", symbol: "circle", symbolSize: 5,
          lineStyle: { color: "#9ca3af", width: 1.6 }, itemStyle: { color: "#9ca3af" },
          data: ms.map(function (m) { return m.bench_ret == null ? null : +(m.bench_ret * 100).toFixed(2); }),
        },
        {
          name: "超额", type: "line", symbol: "circle", symbolSize: 5,
          lineStyle: { color: "#c08a2e", width: 1.6, type: "dashed" },
          itemStyle: { color: "#c08a2e" },
          data: ms.map(function (m) { return m.excess == null ? null : +(m.excess * 100).toFixed(2); }),
        },
      ],
    });

    // 表
    var head = ["年月", "执行", "本月收益", bmName, "本月超额", "月内回撤", "成交(买/卖)", "分红", "期末净值", "累计收益"];
    var rows = ms.slice().reverse().map(function (m) {
      var cls = m.month === ACTIVE ? "sel" : "";
      var act = m.action === "调仓" ? "blue" : (m.action === "建仓" ? "buy" : "");
      return '<tr class="' + cls + '" data-m="' + esc(m.month) + '">' +
        '<td class="l bold">' + esc(m.label) + "</td>" +
        '<td><span class="pill ' + act + '">' + esc(m.action) + "</span></td>" +
        '<td class="num ' + tone(m.ret) + '">' + norm(m.ret) + "</td>" +
        '<td class="num dim">' + norm(m.bench_ret) + "</td>" +
        '<td class="num ' + tone(m.excess) + ' bold">' + norm(m.excess) + "</td>" +
        '<td class="num dim">' + dd(m.mdd) + "</td>" +
        '<td class="num dim">' + (m.trade_count ? m.trade_count + "（" + m.buy_count + "/" + m.sell_count + "）" : "—") + "</td>" +
        '<td class="num dim">' + (m.div_amount ? money(m.div_amount) : "—") + "</td>" +
        '<td class="num">' + money(m.end_equity) + "</td>" +
        '<td class="num ' + tone(m.cum_ret) + '">' + norm(m.cum_ret) + "</td>" +
        "</tr>";
    }).join("");

    var t = $("mtable");
    t.className = "tbl clickable";
    t.innerHTML = "<thead><tr>" + head.map(function (h) { return "<th>" + esc(h) + "</th>"; }).join("") +
      "</tr></thead><tbody>" + rows + "</tbody>";

    t.querySelectorAll("tbody tr").forEach(function (tr) {
      tr.addEventListener("click", function () {
        ACTIVE = tr.getAttribute("data-m");
        t.querySelectorAll("tbody tr").forEach(function (x) { x.classList.remove("sel"); });
        tr.classList.add("sel");
        renderMonthReport(ACTIVE);
        var card = $("mreport-card");
        if (card && !card.hidden) card.scrollIntoView({ behavior: "smooth", block: "nearest" });
      });
    });
  }

  function renderMonthReport(ym) {
    var m = (DATA.months || []).filter(function (x) { return x.month === ym; })[0];
    var card = $("mreport-card");
    if (!m) { card.hidden = true; return; }
    card.hidden = false;
    var bmName = (DATA.meta || {}).benchmark || "中证500";

    $("mreport-hd").innerHTML = esc(m.label) + " · 执行报表" +
      '<span class="hd-note">' + esc(m.base_date) + " → " + esc(m.end_date) +
      "　" + m.days + " 个交易日</span>" +
      '<span class="hd-note right">本月 ' + norm(m.ret) + "　" + esc(bmName) + " " +
      norm(m.bench_ret) + "　超额 " + norm(m.excess) + "</span>";

    var metrics = [
      { l: "期初净值", v: money(m.start_equity), c: "flat" },
      { l: "期末净值", v: money(m.end_equity), c: "flat" },
      { l: "本月收益", v: norm(m.ret), c: tone(m.ret) },
      { l: "本月" + bmName, v: norm(m.bench_ret), c: tone(m.bench_ret) },
      { l: "本月超额", v: norm(m.excess), c: tone(m.excess) },
      { l: "月内最大回撤", v: dd(m.mdd), c: "flat" },
    ];
    var html = '<div class="rep-metrics">' + metrics.map(function (it) {
      return '<div class="kpi"><div class="kpi-l">' + esc(it.l) + '</div>' +
        '<div class="kpi-v num ' + it.c + '">' + esc(it.v) + "</div></div>";
    }).join("") + "</div>";

    html += '<div class="rep-body">';
    html += '<div class="rep-sub"><b>成交明细</b>' +
      '<span class="pill">买 ' + m.buy_count + " · 卖 " + m.sell_count + "</span>" +
      (m.rebalance_dates && m.rebalance_dates.length
        ? '<span class="pill">调仓日 ' + esc(m.rebalance_dates.join(" / ")) + "</span>" : "") +
      "</div>";

    if (!m.trades || !m.trades.length) {
      html += '<div class="rep-empty">本月无成交，持仓保持不变（月末信号未触发换股）</div>';
    } else {
      html += '<div class="tbl-wrap"><table class="tbl"><thead><tr>' +
        ["日期", "方向", "名称", "代码", "股数", "成交价", "金额"].map(function (h) {
          return "<th>" + h + "</th>";
        }).join("") + "</tr></thead><tbody>" +
        m.trades.map(function (t) {
          var side = t.side === "BUY" ? "买入" : "卖出";
          return "<tr><td class=\"num dim\">" + esc(t.date) + "</td>" +
            '<td><span class="pill ' + (t.side === "BUY" ? "buy" : "sell") + '">' + side + "</span></td>" +
            '<td class="l bold">' + esc(t.name) + '</td><td class="num dim">' + esc(t.code || "") + "</td>" +
            '<td class="num">' + money(t.shares) + '</td><td class="num">' + (t.price || 0).toFixed(2) + "</td>" +
            '<td class="num">' + money(t.value) + "</td></tr>";
        }).join("") + "</tbody></table></div>";
    }

    if (m.dividends && m.dividends.length) {
      html += '<div class="rep-sub"><b>分红入账</b><span class="pill">合计 ' + money(m.div_amount) +
        ' 元</span></div><div class="tbl-wrap"><table class="tbl"><thead><tr>' +
        ["除权日", "名称", "股数", "到账"].map(function (h) { return "<th>" + h + "</th>"; }).join("") +
        "</tr></thead><tbody>" + m.dividends.map(function (d) {
          return '<tr><td class="num dim">' + esc(d.date) + '</td><td class="l bold">' + esc(d.name) +
            '</td><td class="num">' + money(d.shares) + '</td><td class="num up">' + money(d.amount) + "</td></tr>";
        }).join("") + "</tbody></table></div>";
    }

    if (m.skipped && m.skipped.length) {
      html += '<div class="rep-sub"><b>未成交</b><span class="pill">' + m.skipped.length +
        ' 笔</span></div><div class="tbl-wrap"><table class="tbl"><thead><tr>' +
        ["日期", "名称", "方向", "原因"].map(function (h) { return "<th>" + h + "</th>"; }).join("") +
        "</tr></thead><tbody>" + m.skipped.map(function (s) {
          return '<tr><td class="num dim">' + esc(s.date) + '</td><td class="l bold">' + esc(s.name) +
            "</td><td>" + (s.side === "BUY" ? "买入" : "卖出") +
            '</td><td class="dim">' + esc(s.reason || "—") + "</td></tr>";
        }).join("") + "</tbody></table></div>";
    }

    html += "</div>";
    $("mreport").innerHTML = html;
  }

  function renderPositions() {
    var ps = DATA.positions || [];
    var a = DATA.account || {};
    $("pos-note").textContent = ps.length + " 只 · 市值 " + money(a.market_value) +
      " 元 · 现金 " + money(a.cash) + " 元";
    var t = $("ptable");
    if (!ps.length) { t.innerHTML = '<tbody><tr><td class="empty">当前空仓</td></tr></tbody>'; return; }
    var head = ["名称", "代码", "股数", "买入价", "现价", "市值", "浮动盈亏", "收益率", "PE", "PB", "买入日"];
    t.innerHTML = "<thead><tr>" + head.map(function (h) { return "<th>" + h + "</th>"; }).join("") +
      "</tr></thead><tbody>" + ps.map(function (p) {
        var r = p.ret_adj == null ? p.pnl_pct : p.ret_adj;
        return '<tr><td class="l bold">' + esc(p.name) + '</td><td class="num dim">' + esc(p.code) + "</td>" +
          '<td class="num">' + money(p.shares) + '</td><td class="num">' + (p.buy_price || 0).toFixed(2) + "</td>" +
          '<td class="num">' + (p.cur_price || 0).toFixed(2) + "</td>" +
          '<td class="num">' + money(p.value) + "</td>" +
          '<td class="num ' + tone(p.pnl) + '">' + (nz(p.pnl) ? "—" : (p.pnl >= 0 ? "+" : "") + money(p.pnl, 0)) + "</td>" +
          '<td class="num ' + tone(r) + ' bold">' + norm(r) + "</td>" +
          '<td class="num dim">' + (nz(p.pe) ? "—" : Number(p.pe).toFixed(1)) + "</td>" +
          '<td class="num dim">' + (nz(p.pb) ? "—" : Number(p.pb).toFixed(2)) + "</td>" +
          '<td class="num dim">' + esc(p.buy_date || "") + "</td></tr>";
      }).join("") + "</tbody>";
  }

  function renderTrades() {
    var ts = DATA.trades || [];
    $("trade-note").textContent = "共 " + ts.length + " 笔（倒序）";
    var t = $("ttable");
    if (!ts.length) { t.innerHTML = '<tbody><tr><td class="empty">暂无成交</td></tr></tbody>'; return; }
    var head = ["日期", "方向", "名称", "代码", "股数", "成交价", "金额"];
    t.innerHTML = "<thead><tr>" + head.map(function (h) { return "<th>" + h + "</th>"; }).join("") +
      "</tr></thead><tbody>" + ts.map(function (x) {
        var side = x.side === "BUY" ? "买入" : "卖出";
        return '<tr><td class="num dim">' + esc(x.date) + "</td>" +
          '<td><span class="pill ' + (x.side === "BUY" ? "buy" : "sell") + '">' + side + "</span></td>" +
          '<td class="l bold">' + esc(x.name) + '</td><td class="num dim">' + esc(x.code || "") + "</td>" +
          '<td class="num">' + money(x.shares) + '</td><td class="num">' + (x.price || 0).toFixed(2) + "</td>" +
          '<td class="num">' + money(x.value) + "</td></tr>";
      }).join("") + "</tbody>";
  }

  function renderDividends() {
    var ds = DATA.dividends || [];
    var card = $("divcard");
    if (!ds.length) { card.hidden = true; return; }
    card.hidden = false;
    var total = (DATA.account || {}).div_total;
    $("div-note").textContent = "共 " + ds.length + " 笔 · 累计 " + money(total) + " 元（已扣红利税）";
    var t = $("dtable");
    var head = ["除权日", "名称", "股数", "每股派息", "到账"] ;
    t.innerHTML = "<thead><tr>" + head.map(function (h) { return "<th>" + h + "</th>"; }).join("") +
      "</tr></thead><tbody>" + ds.map(function (d) {
        return '<tr><td class="num dim">' + esc(d.date) + '</td><td class="l bold">' + esc(d.name) +
          '</td><td class="num">' + money(d.shares) + "</td>" +
          '<td class="num dim">' + (nz(d.per_share) ? "—" : Number(d.per_share).toFixed(3)) + "</td>" +
          '<td class="num up">' + money(d.amount) + "</td></tr>";
      }).join("") + "</tbody>";
  }

  function renderFoot() {
    var m = DATA.meta || {};
    $("foot").innerHTML =
      esc(m.strategy) + "　·　" + esc(m.version) + "　·　数据更新 " + esc(m.generated_at) +
      "<br>模拟盘记录，非真实资金交易，仅供研究记录，不构成投资建议";
  }

  /* ---------------- 启动 ---------------- */
  (async function boot() {
    try {
      var res = await fetch(DATA_URL + "?t=" + Date.now(), { cache: "no-store" });
      if (!res.ok) throw new Error("数据文件读取失败（" + res.status + "）");
      PAYLOAD = await res.json();
    } catch (e) {
      showGate("数据加载失败：" + e.message);
      $("gate-btn").disabled = true;
      return;
    }
    var saved = null;
    try { saved = sessionStorage.getItem(SESSION_KEY); } catch (_) {}
    if (saved) {
      try { await enter(saved, true); return; } catch (_) {
        try { sessionStorage.removeItem(SESSION_KEY); } catch (e2) {}
      }
    }
    showGate();
  })();
})();
