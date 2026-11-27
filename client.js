/*
 * dsh-panel-opacity — 分别控制「聊天区 / 输入框 / 顶部栏 / 侧边栏」不透明度。
 *
 * 设计取舍（都是为了让别的插件别被牵连）：
 *   1. 不改任何 token 的主题层：四块各自用元素级 background 覆写，谁用哪个 token 都不动。
 *   2. 不碰 dsh-boot-suite 的文件。它写 .mP3x-q_centerCol 这类 hash 类名（特异性 0,1,0），
 *      本插件用 [class*="_centerCol"] 这类与 hash 无关的属性选择器，特异性更高，
 *      所以谁先注入、谁后注入都不影响结果。
 *   3. 唯一改 token 的地方是「侧边栏列上重绑 --dsw-specific-sidebar-fill」。
 *      自定义属性按 DOM 树继承，这一层重绑只影响侧边栏子树，
 *      顶部栏（frame 的 ::before）和整窗底板（frame）是它的祖先/兄弟，读不到这个值。
 *   4. 明暗两套色值靠 body 上的 data-ds-dark-theme 属性自动切换，不需要监听 theme/change。
 *   5. 设置只在 localStorage，不写 profile 配置；禁用插件即回到原生外观。
 */
window.__ModuleLoader__.load({
  id: 'dsh-panel-opacity',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useState, useEffect } = React;

    const NS = 'dsh-panel-opacity';
    const STYLE_ID = 'dsh-panel-opacity-style';
    const STORAGE_KEY = 'dsh-panel-opacity.v1';

    /** 滑块顺序即设置页展示顺序。 */
    const FIELDS = ['chat', 'input', 'top', 'side'];

    /** 默认值贴着当前观感：聊天/顶部 74%，侧边栏 35%，输入框 100%（等于原生实色）。 */
    const DEFAULTS = Object.freeze({ chat: 74, input: 100, top: 74, side: 35 });

    /* 面板底色的 RGB 常量：浅色纯白、深色 #161820（与既有壁纸插件的观感衔接）。
       全部走 rgba() 字面量，不依赖 color-mix()/变量解析，老内核也不会整条声明失效。 */
    const LIGHT_RGB = '255,255,255';
    const DARK_RGB = '22,24,32';

    /* 与 hash 无关的锚点，理由见文件头。 */
    const SEL = {
      chat: '[class*="_centerCol"]',
      input: '[data-conversation-region="composer"] [class*="_card"]',
      side: '[class*="_sidebarCol"]',
    };
    /* 布局里唯一的那个 frame 才含侧边栏列；其它包也有 *_frame，靠 :has 区分开。 */
    const FRAME = '[class*="_frame"]:has([class*="_sidebarCol"])';

    const DICTS = {
      zh: {
        nav: '界面透明度',
        intro: '四块面板各自独立，互不影响。100% 为完全不透明（实色），数值越小透出越多。',
        hint: '聊天区和侧边栏要透出壁纸，需要装有壁纸/底图类插件；没有底图时只会露出应用底色。',
        chat: '聊天区',
        chatDesc: '中间会话列。',
        input: '输入框',
        inputDesc: '底部输入卡片（以及输入区里的附件卡）。',
        top: '顶部栏',
        topDesc: '窗口最上方可拖动的标题条。',
        side: '侧边栏',
        sideDesc: '左侧导航整列。',
        reset: '恢复默认',
        resetNote: '默认：聊天 74%、输入框 100%、顶部 74%、侧边栏 35%。',
      },
      en: {
        nav: 'Panel opacity',
        intro: 'Each surface is independent. 100% is fully opaque; lower values reveal more of what is behind.',
        hint: 'The chat column and sidebar only show a wallpaper when a background plugin supplies one.',
        chat: 'Chat column',
        chatDesc: 'The center conversation column.',
        input: 'Composer',
        inputDesc: 'The bottom input card, plus attachment cards inside the input area.',
        top: 'Title bar',
        topDesc: 'The draggable strip at the very top of the window.',
        side: 'Sidebar',
        sideDesc: 'The whole left navigation column.',
        reset: 'Reset to defaults',
        resetNote: 'Defaults: chat 74%, composer 100%, title bar 74%, sidebar 35%.',
      },
    };

    /* ── 状态（模块级，设置页与样式表共用一份） ─────────────────────────── */

    function clampInt(value, fallback) {
      const n = Number(value);
      if (!Number.isFinite(n)) return fallback;
      return Math.min(100, Math.max(0, Math.round(n)));
    }

    function readState() {
      const next = { ...DEFAULTS };
      try {
        const raw = window.localStorage.getItem(STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          for (const key of FIELDS) {
            if (parsed && Object.prototype.hasOwnProperty.call(parsed, key)) {
              next[key] = clampInt(parsed[key], DEFAULTS[key]);
            }
          }
        }
      } catch (error) {
        /* 存储坏了就用默认值，不阻断外观。 */
      }
      return next;
    }

    function writeState(values) {
      try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(values));
      } catch (error) {
        /* 隐私模式写不进去就算了，本次会话仍然生效。 */
      }
    }

    let current = readState();
    const subscribers = new Set();

    /* ── 样式表 ─────────────────────────────────────────────────────────── */

    function mix(dark, pct) {
      const alpha = (pct / 100).toFixed(2);
      return `rgba(${dark ? DARK_RGB : LIGHT_RGB}, ${alpha})`;
    }

    function rule(target, pct, dark) {
      const fill = mix(dark, pct);
      if (target === 'top') {
        const prefix = dark
          ? 'html[data-windows-titlebar] body[data-ds-dark-theme]'
          : 'html[data-windows-titlebar]:not([data-ds-dark-theme]) body:not([data-ds-dark-theme])';
        return `${prefix} ${FRAME}::before { background: ${fill} !important; }`;
      }
      const prefix = dark ? 'body[data-ds-dark-theme]' : 'body:not([data-ds-dark-theme])';
      if (target === 'side') {
        /* 列自己持底，同时把 token 重绑到同一个值，让列内读该 token 的容器一起跟随。 */
        return `${prefix} ${SEL.side} { background: ${fill} !important; --dsw-specific-sidebar-fill: ${fill} !important; }`;
      }
      return `${prefix} ${SEL[target]} { background: ${fill} !important; }`;
    }

    function buildCss(values) {
      const lines = ['/* dsh-panel-opacity: generated, do not edit */'];
      /* 整窗底板让开，让壁纸层能透上来；只让背景透明，不动 padding/圆角/拖拽区。 */
      lines.push(`html[data-windows-titlebar] body ${FRAME} { background: transparent !important; }`);
      for (const target of FIELDS) {
        lines.push(rule(target, values[target], false));
        lines.push(rule(target, values[target], true));
      }
      return lines.join('\n');
    }

    function ensureStyleElement() {
      let el = document.getElementById(STYLE_ID);
      if (!el) {
        el = document.createElement('style');
        el.id = STYLE_ID;
        el.setAttribute('data-plugin', 'panel-opacity');
        document.head.appendChild(el);
      }
      return el;
    }

    function paint(values) {
      if (typeof document === 'undefined' || !document.head) return;
      ensureStyleElement().textContent = buildCss(values);
    }

    function setAll(next) {
      current = next;
      writeState(next);
      paint(next);
      for (const fn of subscribers) {
        try { fn(next); } catch (error) { /* 单个订阅者出错不影响其它 */ }
      }
    }

    /* ── 设置页 ─────────────────────────────────────────────────────────── */

    const STYLES = {
      page: {
        display: 'flex', flexDirection: 'column', width: '100%', maxWidth: 760, paddingBottom: 24,
        color: 'var(--dsw-alias-label-primary)', fontSize: 14, lineHeight: '22px',
      },
      intro: { color: 'var(--dsw-alias-label-secondary)', marginBottom: 6 },
      hint: { color: 'var(--dsw-alias-label-tertiary)', fontSize: 12, lineHeight: '18px', marginBottom: 14 },
      row: {
        display: 'flex', alignItems: 'center', gap: 16, minHeight: 56,
        borderTop: '0.5px solid var(--dsw-alias-border-l1)',
      },
      rowText: { flex: '1 1 auto', minWidth: 0, padding: '10px 0' },
      rowLabel: { color: 'var(--dsw-alias-label-primary)' },
      rowDesc: { color: 'var(--dsw-alias-label-tertiary)', fontSize: 12, lineHeight: '18px' },
      range: {
        flex: 'none', width: 190, height: 20, cursor: 'pointer',
        accentColor: 'var(--dsw-alias-brand-primary)',
        background: 'transparent', border: 'none', padding: 0,
      },
      value: {
        flex: 'none', width: 52, textAlign: 'right', color: 'var(--dsw-alias-label-secondary)',
        fontVariantNumeric: 'tabular-nums', fontSize: 13,
      },
      foot: { marginTop: 18, display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' },
      button: {
        height: 30, padding: '0 14px', borderRadius: 8, cursor: 'pointer',
        color: 'var(--dsw-alias-label-primary)', background: 'var(--dsw-alias-interactive-bg-hover)',
        border: '0.5px solid var(--dsw-alias-border-l1)', fontSize: 13,
      },
      footNote: { color: 'var(--dsw-alias-label-tertiary)', fontSize: 12, lineHeight: '18px' },
    };

    function Row(props) {
      const { label, desc, value, onChange } = props;
      return h('div', { style: STYLES.row }, [
        h('div', { key: 'text', style: STYLES.rowText }, [
          h('div', { key: 'label', style: STYLES.rowLabel }, label),
          desc ? h('div', { key: 'desc', style: STYLES.rowDesc }, desc) : null,
        ]),
        h('input', {
          key: 'range',
          type: 'range',
          min: 0,
          max: 100,
          step: 1,
          value,
          'aria-label': label,
          style: STYLES.range,
          onChange: (event) => onChange(clampInt(event.target.value, value)),
        }),
        h('div', { key: 'value', style: STYLES.value }, `${value}%`),
      ]);
    }

    function PanelOpacitySection(props) {
      const t = props.t;
      const [values, setValues] = useState(current);

      useEffect(() => {
        const fn = (next) => setValues(next);
        subscribers.add(fn);
        setValues(current);
        return () => { subscribers.delete(fn); };
      }, []);

      const update = (key, pct) => setAll({ ...current, [key]: pct });

      return h('div', { style: STYLES.page }, [
        h('div', { key: 'intro', style: STYLES.intro }, t('intro')),
        h('div', { key: 'hint', style: STYLES.hint }, t('hint')),
        ...FIELDS.map((key) => h(Row, {
          key,
          label: t(key),
          desc: t(`${key}Desc`),
          value: values[key],
          onChange: (pct) => update(key, pct),
        })),
        h('div', { key: 'foot', style: STYLES.foot }, [
          h('button', {
            key: 'reset',
            type: 'button',
            style: STYLES.button,
            onClick: () => setAll({ ...DEFAULTS }),
          }, t('reset')),
          h('div', { key: 'note', style: STYLES.footNote }, t('resetNote')),
        ]),
      ]);
    }

    /* ── 插件入口 ───────────────────────────────────────────────────────── */

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        /* 样式表：apply 时立即上屏，插件卸载/禁用时整块移除。 */
        ctx.effect(() => {
          paint(current);
          return () => {
            const el = document.getElementById(STYLE_ID);
            if (el) el.remove();
          };
        }, 'panel-opacity: stylesheet');

        ctx.effect(() => ctx.locale.register(NS, DICTS), 'panel-opacity: locale');
        const t = ctx.locale.bind(NS);

        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section',
          id: 'panel-opacity',
          order: 28,
          label: () => t('nav'),
          inject: () => ({ t }),
        }, PanelOpacitySection));
      },
    };
  },
});
