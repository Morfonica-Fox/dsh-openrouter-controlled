// dsh-openrouter client half.
//
// Seats:
//   * `conversation.input.model.options` → the "OpenRouter" row in the composer
//     model menu, which opens the control panel
//   * `shell.overlay`                    → the control panel itself, kept outside
//     the menu so it survives the menu closing
//   * `settings.section`                 → the OpenRouter settings page (API key,
//     endpoint, status)
//
// Hand-written __ModuleLoader__ factory (no build step). The only external
// require is react, which the loader module table provides.
window.__ModuleLoader__.load({ id: "dsh-openrouter-controlled", factory: (require) => {

	var module = { exports: {} };
	var exports = module.exports;
	Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
	const React = require("react");
	const h = React.createElement;
	const { useState, useEffect, useCallback, useMemo, useRef } = React;

	const NS = "openrouter";
	const API = "/openrouter";

	/** How many unselected catalog models the list renders at once. */
	const TAIL_LIMIT_STEP = 40;

	// ---------------------------------------------------------------- copy --

	const en = {
		menuLabel: "OpenRouter",
		menuValue: "Routing & parameters",
		title: "OpenRouter Controlled",
		subtitle: "Applies to every request this route carries.",
		save: "Save",
		saving: "Saving…",
		saved: "Saved. The next request uses it.",
		export: "Export",
		import: "Import",
		openDir: "Open Configure Dir",
		exit: "Exit",
		loading: "Loading…",
		readFailed: "Could not read the settings: ",
		saveFailed: "Could not save: ",
		importFailed: "Import failed: ",
		imported: "Imported.",
		retry: "Retry",
		retryFetch: "Refetch",
		unsavedWarn: "You have unsaved changes.",
		discard: "Discard changes",
		keepEditing: "Keep editing",
		keyMissing: "No API key is stored yet. Open Settings → OpenRouter and save one.",
		notRegistered: "The route is not registered: ",
		jsonTitle: "JSON Force Write",
		jsonHint: "Merged into the request body last, so it wins over every field here. Arrays replace instead of merging.",
		jsonFormat: "Format",
		jsonInvalid: "Invalid JSON: ",
		effective: "Will send",
		previewTitle: "Request body preview",
		previewHint: "Read-only and selectable: the body this panel builds from the current settings, using one sample user message. The harness own token budget and the real conversation are not included." ,
		previewRefresh: "Refresh",
		lastServed: "last served",
		reasoningUnsupported: "This model declares no selectable reasoning levels; only Not sent is available (the request then uses the model default).",
		verbosityUnsupported: "Not supported by this model (OpenRouter does not list the verbosity parameter for it).",
		samplingTitle: "Sample Arguments",
		fMaxTokens: "Max tokens",
		fMinP: "Min P",
		fTopA: "Top A",
		fTopLogprobs: "Top logprobs",
		verbosityLabel: "Verbosity",
		reasoningLabel: "Reasoning level",
		reasoningHint: "The model offers only Configured; that means the level chosen here is what the request sends.",
		reasoningOff: "Not sent",
		verbosityOff: "Not sent",		fTemperature: "Temperature",
		fTopP: "Top P",
		fTopK: "Top K",
		fFrequency: "Frequency Penalty",
		fPresence: "Presence Penalty",
		fRepetition: "Repetition Penalty",
		fSeed: "Seed",
		modelsTitle: "Model Select",
		modelsHint: "Tick a model to put it in the candidate list; drag the ticked ones to set their order. The first entry is the model this route really asks for; the rest are fallbacks.",
		search: "Search models",
		refresh: "Refresh catalog",
		refreshing: "Refreshing…",
		refreshAllHint: "Force-refresh the model catalogue and every endpoint row, including its data policy and region (ignores all caches).",
		modelsSourceLive: "live catalog",
		modelsSourceCache: "cached catalog",
		modelsSourceSeed: "built-in list",
		registered: "Route registered: ",
		noMatch: "No model matches that search.",
		showMore: "Show more models",
		selectedCount: "candidate models: ",
		providersLoading: "Reading providers…",
		providersNone: "This model reports no providers.",
		providersError: "Providers could not be read: ",
		attrStandard: "Standard",
		attrFlex: "Flex",
		attrPriority: "Priority",
		attrUltrafast: "Ultrafast",
		attrKeeping: "Keeping",
		attrChecking: "Checking",
		attrZDR: "ZDR",
		attrTraining: "Training",
		attrProvisional: "Provisional",
		attrUnknown: "Unknown policy",
		unavailable: "Unavailable",
		modeRestricted: "Restricted",
		modeByok: "BYOK only",
		colProvider: "Provider Name And Attributes",
		colInput: "Input / Mtok",
		colOutput: "Output / Mtok",
		colCacheRead: "Cache Read / Mtok",
		colAudioCache: "Audio Cache / Mtok",
		colLatency: "Latency",
		colThroughput: "Throughput",
		colStability: "Stability",
		filterTitle: "Provider filters",
		regionLabel: "Region",
		regionNone: "No Region Restricted",
		regionEu: "EU Region",
		regionUs: "US Region",
		regionHint: "EU and US send the request to that in-region host and hide endpoints outside it.",
		retention: "Retention",
		retainPrompts: "Retains prompts",
		zeroRetention: "Zero retention",
		retention30: "30 days retention",
		trains: "Trains",
		byok: "BYOK",
		provisional: "Provisional",
		yes: "Yes",
		no: "No",
		policyUnknownHint: "This catalog reports no data-handling policy, so those badges and filters stay unknown.",
		keyTitle: "API key",
		keyPlaceholder: "sk-or-v1-…",
		keySave: "Save key",
		keyClear: "Remove key",
		keyConfigured: "A key is stored. It is never shown again.",
		keyEnvSource: "The key comes from the environment, so there is nothing to remove here.",
		allowHint: "Tick a provider to allow it for this model (at least one stays on); ticked providers always sit above unticked ones. The ticked providers are sent to OpenRouter as provider.only (nothing is sent as provider.only when every provider is ticked). Dragging arranges the rows: the order of the ticked providers is sent as provider.order (ticked providers only), which OpenRouter tries first; unticked providers never enter provider.order.",
		noneAllowed: "No provider is allowed for this model. Requests will fail until you enable at least one.",
		allowColumn: "Allow this provider",
		legacyLimits: "This route still carries the older global provider only/ignore lists. They are no longer sent to OpenRouter; clear them to keep the state clean.",
		clear: "Clear them",
		keyNotConfigured: "No key is stored.",
		keyEnv: "Credential reference: ",
		baseTitle: "Endpoint",
		basePlaceholder: "https://openrouter.ai/api/v1",
		baseHint: "Leave empty for the public endpoint (the region switch above still applies).",
		statusTitle: "Status",
		stateFile: "State file: ",
		seeComposer: "Routing, model and provider choices live in the composer's model menu → OpenRouter.",
		removeConfirm: "Remove the saved key?",
		confirmYes: "Remove",
		confirmNo: "Cancel",
		on: "On",
		off: "Off",
	}

	const zh = {
		menuLabel: "OpenRouter",
		menuValue: "路由与参数",
		title: "OpenRouter Controlled",
		subtitle: "作用于这个路由发出的每一个请求。",
		save: "保存",
		saving: "保存中…",
		saved: "已保存。下一次请求即生效。",
		export: "导出",
		import: "导入",
		openDir: "打开配置目录",
		exit: "退出",
		loading: "加载中…",
		readFailed: "读取设置失败：",
		saveFailed: "保存失败：",
		importFailed: "导入失败：",
		imported: "已导入。",
		retry: "重试",
		retryFetch: "重新拉取",
		unsavedWarn: "有未保存的修改。",
		discard: "放弃修改",
		keepEditing: "继续编辑",
		keyMissing: "还没有保存 API Key。请到 设置 → OpenRouter 里填一个。",
		notRegistered: "路由未注册：",
		jsonTitle: "JSON 强制写入",
		jsonHint: "最后合并进请求体，因此覆盖这里的所有字段。数组是整体替换，不是合并。",
		jsonFormat: "格式化",
		jsonInvalid: "JSON 无效：",
		effective: "将发送",
		previewTitle: "请求体预览",
		previewHint: "只读、可选中：这是当前参数下合成的请求体（用一条示例用户消息；不含 Harness 自己的预算和真实对话）。",
		previewRefresh: "刷新",
		lastServed: "上次实际",
		reasoningUnsupported: "该模型未声明可选推理等级，只能选「不发送」（由模型默认决定）。",
		verbosityUnsupported: "该模型不支持 verbosity（OpenRouter 的能力列表里没有这个参数）。",
		samplingTitle: "采样参数",
		fMaxTokens: "Max tokens",
		fMinP: "Min P",
		fTopA: "Top A",
		fTopLogprobs: "Top logprobs",
		verbosityLabel: "Verbosity",
		reasoningLabel: "Reasoning level",
		reasoningHint: "The model offers only Configured; that means the level chosen here is what the request sends.",
		reasoningOff: "Not sent",
		verbosityOff: "Not sent",		fTemperature: "Temperature",
		fTopP: "Top P",
		fTopK: "Top K",
		fFrequency: "Frequency Penalty",
		fPresence: "Presence Penalty",
		fRepetition: "Repetition Penalty",
		fSeed: "Seed",
		modelsTitle: "模型选择",
		modelsHint: "勾选把模型加入候选列表，拖动已勾选的模型调整顺序；第一项就是这个路由真正请求的模型，其余作为兜底。",
		search: "搜索模型",
		refresh: "刷新目录",
		refreshing: "刷新中…",
		refreshAllHint: "强制刷新模型目录和所有端点行（含数据政策与区域），忽略全部缓存。",
		modelsSourceLive: "实时目录",
		modelsSourceCache: "缓存目录",
		modelsSourceSeed: "内置列表",
		registered: "路由已注册：",
		noMatch: "没有匹配的模型。",
		showMore: "显示更多模型",
		selectedCount: "候选模型数：",
		providersLoading: "正在读取供应商…",
		providersNone: "这个模型没有报告供应商。",
		providersError: "供应商读取失败：",
		attrStandard: "Standard",
		attrFlex: "Flex",
		attrPriority: "Priority",
		attrUltrafast: "Ultrafast",
		attrKeeping: "保留不训练",
		attrChecking: "合规审查",
		attrZDR: "无数据保留",
		attrTraining: "用于训练",
		attrProvisional: "临时供应商",
		attrUnknown: "政策未知",
		unavailable: "不可用",
		modeRestricted: "对账户不开放",
		modeByok: "仅限 BYOK",
		colProvider: "供应商与属性",
		colInput: "输入 / 百万",
		colOutput: "输出 / 百万",
		colCacheRead: "缓存读取 / 百万",
		colAudioCache: "音频缓存 / 百万",
		colLatency: "延迟",
		colThroughput: "吞吐",
		colStability: "可用率",
		filterTitle: "供应商筛选",
		regionLabel: "区域",
		regionNone: "不限区域",
		regionEu: "EU 区域",
		regionUs: "US 区域",
		regionHint: "EU / US 会把请求发到对应区域内主机，并隐藏区域外的端点。",
		retention: "保留",
		retainPrompts: "保留提示词",
		zeroRetention: "零保留",
		retention30: "保留 30 天",
		trains: "训练",
		byok: "BYOK",
		provisional: "临时",
		yes: "是",
		no: "否",
		policyUnknownHint: "这个目录没有提供数据处理政策，相关标记与筛选显示为未知。",
		keyTitle: "API Key",
		keyPlaceholder: "sk-or-v1-…",
		keySave: "保存 Key",
		keyClear: "删除 Key",
		keyConfigured: "已保存 Key，之后不会再显示明文。",
		keyEnvSource: "Key 来自环境变量，这里没有可删除的值。",
		allowHint: "勾选=允许该供应商（至少保留一个）；选中的供应商总排在未选中的之上。允许列表作为 provider.only 发给 OpenRouter（全部勾选时不发送 provider.only）。拖动可调整顺序：选中供应商的排列顺序会作为 provider.order 发送（只含选中的供应商），OpenRouter 会按这个顺序优先尝试；未选中的不会进入 provider.order。",
		noneAllowed: "这个模型没有允许任何供应商，请求会被拒绝，请至少勾选一个。",
		allowColumn: "允许该供应商",
		legacyLimits: "这个路由还带着上一版的全局供应商 only/ignore 列表；它们已经不会再发送给 OpenRouter，清除即可。",
		clear: "清除",
		keyNotConfigured: "尚未保存 Key。",
		keyEnv: "凭据名：",
		baseTitle: "接口地址",
		basePlaceholder: "https://openrouter.ai/api/v1",
		baseHint: "留空使用官方地址（上面的区域开关仍然生效）。",
		statusTitle: "状态",
		stateFile: "状态文件：",
		seeComposer: "路由、模型与供应商的选择在对话框模型菜单 → OpenRouter 里。",
		removeConfirm: "要删除已保存的 Key 吗？",
		confirmYes: "删除",
		confirmNo: "取消",
		on: "开",
		off: "关",
	}

	function preferredLanguage() {
		try {
			const tag = String((typeof navigator !== "undefined" && navigator.language) || "").toLowerCase();
			return tag.indexOf("zh") === 0 ? "zh" : "en";
		} catch (_error) {
			return "en";
		}
	}

	/** Assigned inside apply() when the locale service is available. */
	let serviceTranslate = null;

	function t(key) {
		if (serviceTranslate !== null) {
			try {
				const value = serviceTranslate(key);
				if (typeof value === "string" && value !== key) return value;
			} catch (_error) {
				// Fall through to the local table.
			}
		}
		const table = preferredLanguage() === "zh" ? zh : en;
		return table[key] !== undefined ? table[key] : en[key] !== undefined ? en[key] : key;
	}

	// ------------------------------------------------------------- styling --

	// The last four rules reach into the native DSH model picker (they are the only
	// ones not scoped to .dsh-or-):
	//  · the picker list is a column of provider sections; making it a flex column
	//    lets the OpenRouter Controlled group (holding the "configured" model) be
	//    raised above DeepSeek Account with `order`, so Configured is the first row.
	//  · glass themes decorate every [role="menu"] as a floating glass surface; the
	//    model list inside the picker carries that role too and so gained a second,
	//    darker bordered box. The rules strip that decoration from the list only, so
	//    it sits plainly on the picker card again like the stock DSH picker.
	const CSS = [
		".dsh-or-overlay{position:fixed;inset:0;z-index:2100;pointer-events:auto;display:flex;align-items:center;justify-content:center;padding:16px;background:rgba(6,6,9,.55)}",
		".dsh-or-card{box-sizing:border-box;display:flex;flex-direction:column;width:min(1240px,calc(100vw - 24px));max-height:calc(100vh - 32px);border-radius:14px;border:1px solid var(--dsw-alias-border-l2,var(--dsw-alias-border-l1));background:var(--dsw-alias-bg-layer-1,rgba(24,24,28,.94));backdrop-filter:blur(30px) saturate(1.15);-webkit-backdrop-filter:blur(30px) saturate(1.15);color:var(--dsw-alias-label-primary);box-shadow:var(--dsw-elevation-prominent,0 18px 48px rgba(0,0,0,.45));overflow:hidden;font-size:13px;line-height:1.5}",
		".dsh-or-card:focus{outline:none}",
		".dsh-or-card{pointer-events:auto}",
		".dsh-or-head{display:flex;align-items:center;gap:12px;padding:12px 16px;border-bottom:1px solid var(--dsw-alias-border-l1)}",
		".dsh-or-title{margin:0;font-size:14px;font-weight:600;letter-spacing:.01em}",
		".dsh-or-sub{margin:2px 0 0;font-size:11px;color:var(--dsw-alias-label-tertiary)}",
		".dsh-or-grow{flex:1 1 auto}",
		".dsh-or-close{border:0;background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer;font-size:18px;line-height:1;padding:2px 7px;border-radius:6px}",
		".dsh-or-close:hover{background:var(--dsw-alias-interactive-bg-hover)}",
		".dsh-or-body{flex:1 1 auto;overflow:auto;padding:12px 16px 16px}",
		".dsh-or-sec{border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:transparent;margin:0 0 12px;overflow:visible}",
		".dsh-or-secHead{display:flex;align-items:center;gap:8px;padding:7px 10px;background:transparent;border-bottom:1px solid var(--dsw-alias-border-l1);font-size:12px;font-weight:600}",
		".dsh-or-secBody{padding:10px}",
		".dsh-or-foot{display:flex;align-items:center;gap:8px;padding:9px 16px;border-top:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1)}",
		".dsh-or-btn{border:1px solid var(--dsw-alias-border-l1);background:transparent;color:inherit;border-radius:7px;padding:5px 12px;font-size:12px;cursor:pointer;white-space:nowrap}",
		".dsh-or-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}",
		".dsh-or-btn:disabled{opacity:.5;cursor:default}",
		".dsh-or-btnPrimary{border-color:transparent;background:var(--dsw-alias-button-primary-fill,var(--dsw-alias-brand-primary));color:var(--dsw-alias-label-primary-foreground,#fff)}",
		".dsh-or-btnPrimary:hover:not(:disabled){filter:brightness(1.06)}",
		".dsh-or-note{margin:0 0 8px;font-size:12px;color:var(--dsw-alias-label-tertiary)}",
		".dsh-or-hint{font-size:11px;color:var(--dsw-alias-label-tertiary)}",
		".dsh-or-warn{margin:0 0 10px;padding:7px 10px;font-size:12px;border-radius:8px;border:1px solid var(--dsw-alias-border-l1);color:var(--dsw-alias-state-warn-primary);background:var(--dsw-alias-bg-layer-2)}",
		".dsh-or-bad{margin:0;padding:7px 10px;font-size:12px;border-radius:8px;color:var(--dsw-alias-state-error-primary);background:var(--dsw-alias-bg-layer-2)}",
		".dsh-or-ok{margin:0;padding:7px 10px;font-size:12px;border-radius:8px;color:var(--dsw-alias-state-success-primary);background:var(--dsw-alias-bg-layer-2)}",
		".dsh-or-input,.dsh-or-select,.dsh-or-textarea{box-sizing:border-box;width:100%;border:1px solid var(--dsw-alias-border-l1);border-radius:7px;background:var(--dsw-alias-bg-layer-2);color:inherit;font:inherit;padding:5px 8px}",
		".dsh-or-input:focus-visible,.dsh-or-select:focus-visible,.dsh-or-textarea:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}",
		".dsh-or-textarea{min-height:120px;font-family:ui-monospace,'Cascadia Mono',Consolas,monospace;font-size:12px;line-height:1.55;resize:vertical}",
		".dsh-or-inline{display:flex;flex-wrap:wrap;align-items:center;gap:8px}",
		".dsh-or-field{display:flex;flex-direction:column;gap:4px;margin:0 0 10px}",
		".dsh-or-label{font-size:12px;font-weight:600}",
		".dsh-or-samplingRow{display:grid;grid-template-columns:28px 106px minmax(0,1fr);gap:6px;align-items:center;padding:1px 0}",
		".dsh-or-cardSec{display:flex;flex-direction:column;margin:2px 0 10px}",
		".dsh-or-cardHead{font-size:11px;font-weight:600;color:var(--dsw-alias-label-secondary);letter-spacing:.02em;margin:0 0 4px}",
		".dsh-or-samplingGrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(228px,1fr));column-gap:18px;row-gap:0}",
		".dsh-or-samplingHint{margin:1px 0 4px 140px}",
		".dsh-or-samplingRow .dsh-or-tap{min-width:24px;min-height:24px}",
		".dsh-or-samplingRow .dsh-or-input{height:24px;padding:1px 7px;font-size:11px;border-radius:6px}",
		".dsh-or-confirm{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:0 0 10px;padding:8px 10px;border-radius:8px;border:1px solid var(--dsw-alias-state-warn-primary);background:var(--dsw-alias-bg-layer-2);font-size:12px}",
		".dsh-or-search{flex:1 1 240px;min-width:180px}",
		".dsh-or-list{max-height:none}",
		".dsh-or-mrow{display:flex;align-items:center;gap:7px;padding:4px 8px;border-radius:6px;cursor:default}",
		".dsh-or-mrow:hover{background:var(--dsw-alias-interactive-bg-hover)}",
		".dsh-or-mrow[data-drag=1]{cursor:grab}",
		".dsh-or-mrow[data-over=true]{box-shadow:inset 0 2px 0 0 var(--dsw-alias-brand-primary)}",
		".dsh-or-mrow[data-dragging=true]{opacity:.45}",
		".dsh-or-caret{display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;border:0;background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer;padding:0;flex:0 0 auto;border-radius:7px}",
		".dsh-or-caret:hover{background:var(--dsw-alias-interactive-bg-hover)}",
		".dsh-or-caret svg{width:14px;height:14px}",
		".dsh-or-mname{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12px}",
		".dsh-or-mname code{font-family:ui-monospace,'Cascadia Mono',Consolas,monospace;font-size:10px;color:var(--dsw-alias-label-tertiary)}",
		".dsh-or-meta{flex:0 0 auto;font-size:10px;color:var(--dsw-alias-label-tertiary)}",
		".dsh-or-check{width:13px;height:13px;accent-color:var(--dsw-alias-brand-primary);flex:0 0 auto}",
		".dsh-or-expand{padding:0 0 6px 24px}",
		".dsh-or-ptable{width:100%;min-width:880px;border-collapse:collapse;table-layout:fixed;font-size:11px}",
		".dsh-or-ptable th{position:sticky;top:0;z-index:1;background:var(--dsw-alias-bg-overlay);text-align:left;font-weight:600;font-size:10px;color:var(--dsw-alias-label-secondary);padding:5px 6px;border-bottom:1px solid var(--dsw-alias-border-l1);white-space:nowrap}",
		".dsh-or-ptable td{padding:4px 6px;border-bottom:1px solid var(--dsw-alias-border-l1);white-space:nowrap;vertical-align:middle}",
		".dsh-or-ptable tr[data-dragging=true]{opacity:.45}",
		".dsh-or-ptable tr[data-over=true]{box-shadow:inset 0 2px 0 0 var(--dsw-alias-brand-primary)}",
		".dsh-or-ptable tr[data-unavailable=true] td{opacity:.5}",
		".dsh-or-ptable th.dsh-or-num{text-align:right}",
		".dsh-or-num{text-align:right;font-variant-numeric:tabular-nums}",
		".dsh-or-ptable td.dsh-or-provider{padding-right:10px;white-space:normal;overflow:hidden}",
		".dsh-or-providerName{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
		".dsh-or-ptable td.dsh-or-provider .dsh-or-pname{min-width:0}",
		".dsh-or-pname{display:flex;align-items:center;gap:5px;flex-wrap:wrap;min-width:180px}",
		".dsh-or-tags{display:inline-flex;align-items:center;gap:4px;flex-wrap:wrap}",
		".dsh-or-tag{border:1px solid var(--dsw-alias-border-l1);border-radius:4px;padding:0 4px;font-size:9px;line-height:14px;color:var(--dsw-alias-label-secondary);display:inline-flex;align-items:center;gap:3px;white-space:nowrap}",
		".dsh-or-tag svg{width:11px;height:11px;flex:0 0 auto}",
		".dsh-or-tag[data-tone=warn]{color:var(--dsw-alias-state-warn-primary)}",
		".dsh-or-tag[data-tone=ok]{color:var(--dsw-alias-state-success-primary)}",
		".dsh-or-tag[data-tone=info]{color:var(--dsw-alias-state-business-primary,var(--dsw-alias-label-primary))}",
		".dsh-or-tag[data-tone=dim]{color:var(--dsw-alias-label-tertiary)}",
		".dsh-or-filterbar{display:flex;flex-direction:column;gap:5px;padding:7px 9px;margin:0 0 8px;border:1px dashed var(--dsw-alias-border-l1);border-radius:8px;background:transparent}",
		".dsh-or-frow{display:flex;flex-wrap:wrap;align-items:center;gap:26px;font-size:11px}",
		".dsh-or-fgroup{display:inline-flex;align-items:center;gap:9px;padding-right:14px;border-right:1px solid var(--dsw-alias-border-l1)}",
		".dsh-or-fgroup:last-child{padding-right:0;border-right:0}",
		".dsh-or-tap{display:inline-flex;align-items:center;justify-content:center;min-width:28px;min-height:28px;border-radius:7px;cursor:pointer;flex:0 0 auto;box-sizing:border-box}",
		".dsh-or-tap:hover{background:var(--dsw-alias-interactive-bg-hover)}",
		".dsh-or-tap .dsh-or-check{width:16px;height:16px;margin:0;cursor:pointer}",
		".dsh-or-choice{display:inline-flex;flex-wrap:wrap;align-items:stretch;box-sizing:border-box;width:fit-content;max-width:100%;justify-self:start;border:1px solid var(--dsw-alias-border-l1);border-radius:999px;overflow:hidden;background:var(--dsw-alias-bg-layer-2);pointer-events:auto}",
		".dsh-or-choiceItem{position:relative;display:inline-flex;align-items:stretch;cursor:pointer;pointer-events:auto}",
		".dsh-or-choiceItem + .dsh-or-choiceItem{border-left:1px solid var(--dsw-alias-border-l1)}",
		".dsh-or-choiceItem input{position:absolute;inset:0;width:100%;height:100%;margin:0;opacity:0;cursor:pointer;pointer-events:auto}",
		".dsh-or-choiceText{display:inline-flex;align-items:center;justify-content:center;min-height:26px;padding:2px 9px;font-size:11px;line-height:17px;color:var(--dsw-alias-label-secondary);white-space:nowrap;user-select:none}",
		".dsh-or-choiceItem:hover .dsh-or-choiceText{background:var(--dsw-alias-interactive-bg-hover)}",
		".dsh-or-choiceItem input:checked + .dsh-or-choiceText{background:var(--dsw-alias-brand-primary);color:var(--dsw-alias-label-primary-foreground,#111);font-weight:600}",
		".dsh-or-choiceItem input:disabled + .dsh-or-choiceText{opacity:.5}",
		".dsh-or-choiceItem input:focus-visible + .dsh-or-choiceText{box-shadow:inset 0 0 0 2px var(--dsw-alias-focus-ring-color,var(--dsw-alias-brand-primary))}",
		".dsh-or-groupLabel{color:var(--dsw-alias-label-tertiary);min-width:52px;flex:0 0 auto}",
		".dsh-or-flabel{color:var(--dsw-alias-label-tertiary);min-width:64px}",
		".dsh-or-radio{display:inline-flex;align-items:center;gap:4px;cursor:pointer}",
		".dsh-or-checkLabel{display:inline-flex;align-items:center;gap:4px;cursor:pointer;color:var(--dsw-alias-label-secondary)}",
		".dsh-or-dots{display:inline-block;width:7px;height:7px;border-radius:50%;background:var(--dsw-alias-brand-primary);flex:0 0 auto}",
		".dsh-or-mono{font-family:ui-monospace,'Cascadia Mono',Consolas,monospace;font-size:11px;color:var(--dsw-alias-label-tertiary);word-break:break-all}",
		".dsh-or-row{box-sizing:border-box;display:flex;align-items:center;gap:6px;width:auto;min-width:100%;height:34px;padding:0 8px;border:0;border-radius:var(--dsw-radius-md,8px);background:transparent;color:var(--dsw-alias-label-primary);font-size:13px;line-height:20px;font-weight:400;text-align:left;cursor:pointer}",
		".dsh-or-row:hover{background:var(--dsw-alias-interactive-bg-hover)}",
		".dsh-or-row:disabled{opacity:.5;cursor:default}",
		".dsh-or-rowLabel{flex:0 0 auto}",
		".dsh-or-rowValue{flex:1 1 auto;text-align:right;color:var(--dsw-alias-label-tertiary);font-size:12px}",
		".dsh-or-rowChevron{flex:0 0 auto;display:inline-flex;width:12px;height:12px;color:var(--dsw-alias-label-tertiary)}",
		".dsh-or-rowChevron svg{width:12px;height:12px}",
		".dsh-or-section{border:1px solid var(--dsw-alias-border-l1);border-radius:10px;padding:12px;margin:0 0 12px;background:var(--dsw-alias-bg-layer-1)}",
		".dsh-or-sectionHead{margin:0 0 8px;font-size:12px;font-weight:600}",
		"[data-model-menu] [role=\"menu\"]:not([hidden]){display:flex;flex-direction:column}",
		"[data-model-menu] [role=\"menu\"]:not([hidden])>section[data-menu-group]:has([data-model-id=\"configured\"]){order:-1}",
		"html body [data-model-menu] [role=\"menu\"]:not([hidden]){background:transparent !important;background-color:transparent !important;box-shadow:none !important;border:0 !important;outline:none !important;backdrop-filter:none !important;-webkit-backdrop-filter:none !important}",
		"html body [data-model-menu] [role=\"menu\"]:not([hidden])::before,html body [data-model-menu] [role=\"menu\"]:not([hidden])::after{display:none !important;content:none !important}",
	].join("");

	function StyleTag() {
		return h("style", null, CSS);
	}

	/**
	 * Keeps one render failure inside this plugin.
	 *
	 * An uncaught throw during render unmounts the whole React root, which from
	 * the outside looks like the application closing its panel (or the page).
	 * Every seat is wrapped in this boundary so a bad row costs one message
	 * instead of the session.
	 */
	class Boundary extends React.Component {
		constructor(props) {
			super(props);
			this.state = { message: "" };
		}

		static getDerivedStateFromError(error) {
			return { message: error && error.message ? String(error.message) : String(error) };
		}

		componentDidCatch(error) {
			try {
				window.console.error("dsh-openrouter: panel render failed", error);
			} catch (_ignored) {
				// Console access is best effort.
			}
		}

		render() {
			if (this.state.message !== "") {
				const text = (this.props.label || "OpenRouter") + ": " + this.state.message;
				if (typeof this.props.onClose === "function") {
					return h("div", {
						style: {
							position: "fixed", left: "50%", bottom: "24px", transform: "translateX(-50%)", zIndex: 2200,
							display: "flex", alignItems: "center", gap: "10px", maxWidth: "min(720px, calc(100vw - 32px))",
							padding: "8px 12px", borderRadius: "10px", border: "1px solid var(--dsw-alias-border-l1)",
							background: "var(--dsw-alias-bg-overlay)", color: "var(--dsw-alias-state-error-primary)",
							fontSize: "12px", lineHeight: "18px", boxShadow: "var(--dsw-elevation-prominent, 0 10px 28px rgba(0,0,0,.3))",
						},
					},
						h("span", { style: { flex: "1 1 auto", minWidth: 0, overflowWrap: "anywhere" } }, text),
						h("button", {
							type: "button",
							className: "dsh-or-btn",
							style: { color: "inherit", borderColor: "currentColor", flex: "0 0 auto" },
							onClick: this.props.onClose,
						}, "×"));
				}
				return h("p", {
					className: "dsh-or-bad",
					style: { padding: "8px" },
				}, text);
			}
			return this.props.children;
		}
	}

	/** A checkbox with a full 28×28 hit area, so it is easy to hit. */
	function TapCheck({ checked, onChange, label, title, disabled }) {
		return h("label", { className: "dsh-or-tap", title: title || label },
			h("input", {
				className: "dsh-or-check",
				type: "checkbox",
				"aria-label": label,
				disabled: disabled === true,
				checked: checked === true,
				onMouseDown: (event) => event.stopPropagation(),
				onChange: (event) => onChange(event.target.checked),
			}));
	}

	/**
	 * Directly clickable options: one value (`value` is a string) or a
	 * multi-select (`value` is a `{[key]: boolean}` map). The selected pill uses
	 * the theme's primary colour, so it follows the active theme.
	 */
	function ChoiceTabs({ options, value, onChange, multiple, label }) {
		const isActive = (key) => (multiple ? !!(value && value[key] === true) : value === key);
		const uid = typeof React.useId === "function" ? React.useId() : "dsh-or-choice";
		return h("div", { className: "dsh-or-choice", role: "group", "aria-label": label },
			options.map((option) => h("label", { key: option.key, className: "dsh-or-choiceItem" },
				h("input", {
					type: multiple ? "checkbox" : "radio",
					name: multiple ? undefined : uid,
					value: option.key,
					checked: isActive(option.key),
					disabled: option.disabled === true,
					"aria-label": option.label,
					onChange: () => {
						if (multiple) onChange(option.key, !isActive(option.key));
						else onChange(option.key);
					},
				}),
				h("span", { className: "dsh-or-choiceText", title: option.title }, option.label))));
	}
	// --------------------------------------------------------------- icons --

	// Lucide glyphs copied from OpenRouter's own provider list (24×24, stroke 2,
	// round caps), so the attribute badges read the same as they do there.
	const ICONS = {
		chevronDown: [["path", { d: "m6 9 6 6 6-6" }]],
		chevronRight: [["path", { d: "m9 6 6 6-6 6" }]],
		shieldCheck: [
			["path", { d: "M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z" }],
			["path", { d: "m9 12 2 2 4-4" }],
		],
		shieldHalf: [
			["path", { d: "M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z" }],
			["path", { d: "M12 22V2" }],
		],
		search: [
			["path", { d: "m21 21-4.34-4.34" }],
			["circle", { cx: 11, cy: 11, r: 8 }],
		],
		fileClock: [
			["path", { d: "M16 22h2a2 2 0 0 0 2-2V8a2.4 2.4 0 0 0-.706-1.706l-3.588-3.588A2.4 2.4 0 0 0 14 2H6a2 2 0 0 0-2 2v2.85" }],
			["path", { d: "M14 2v5a1 1 0 0 0 1 1h5" }],
			["path", { d: "M8 14v2.2l1.6 1" }],
			["circle", { cx: 8, cy: 16, r: 6 }],
		],
		lock: [
			["rect", { x: 3, y: 11, width: 18, height: 11, rx: 2 }],
			["path", { d: "M7 11V7a5 5 0 0 1 10 0v4" }],
		],
		circleQuestion: [
			["circle", { cx: 12, cy: 12, r: 10 }],
			["path", { d: "M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3" }],
			["path", { d: "M12 17h.01" }],
		],
		zap: [["path", { d: "M15.914 4a1.5 1.5 0 00-2.474-1.561l-9 9A1.5 1.5 0 005.5 14h4.002a.5.5 0 01.471.666L8.086 20a1.5 1.5 0 002.475 1.56l9-9A1.5 1.5 0 0018.5 10h-3.997a.5.5 0 01-.472-.667z" }]],
		flask: [
			["path", { d: "M14 2v6a2 2 0 0 0 .245.96l5.51 10.08A2 2 0 0 1 18 22H6a2 2 0 0 1-1.755-2.96l5.51-10.08A2 2 0 0 0 10 8V2" }],
			["path", { d: "M6.453 15h11.094" }],
			["path", { d: "M8.5 2h7" }],
		],
	};

	function Icon({ name, size }) {
		const glyph = ICONS[name] || ICONS.circleQuestion;
		const px = typeof size === "number" && size > 0 ? size : 12;
		return h("svg", {
			width: px,
			height: px,
			style: { display: "block", flex: "0 0 auto" },
			viewBox: "0 0 24 24",
			"aria-hidden": "true",
			fill: "none",
			stroke: "currentColor",
			strokeWidth: 2,
			strokeLinecap: "round",
			strokeLinejoin: "round",
		}, glyph.map((item, index) => h(item[0], Object.assign({ key: index }, item[1]))));
	}

	// --------------------------------------------------------------- store --

	/** Panel open state shared by the menu row and the overlay seat. */
	const panel = {
		open: false,
		listeners: new Set(),
		subscribe(listener) {
			panel.listeners.add(listener);
			return () => panel.listeners.delete(listener);
		},
		get() {
			return panel.open;
		},
		set(open) {
			panel.open = open;
			for (const listener of panel.listeners) listener();
		},
	};

	const useSyncExternalStore = React.useSyncExternalStore;

	function usePanelOpen() {
		if (typeof useSyncExternalStore === "function") {
			return useSyncExternalStore(panel.subscribe, panel.get, panel.get);
		}
		const [open, setOpen] = useState(panel.open);
		useEffect(() => panel.subscribe(() => setOpen(panel.open)), []);
		return open;
	}

	// ---------------------------------------------------------------- fetch --

	async function getJson(path) {
		const response = await fetch(API + path, { cache: "no-store", credentials: "same-origin" });
		const payload = await response.json().catch(() => ({}));
		if (!response.ok) throw new Error(payload && payload.error ? String(payload.error) : "HTTP " + response.status);
		return payload;
	}

	async function postJson(path, body) {
		const response = await fetch(API + path, {
			method: "POST",
			credentials: "same-origin",
			headers: { "content-type": "application/json" },
			body: JSON.stringify(body),
		});
		const payload = await response.json().catch(() => ({}));
		if (!response.ok) throw new Error(payload && payload.error ? String(payload.error) : "HTTP " + response.status);
		return payload;
	}

	// ------------------------------------------------------------ utilities --

	// Mirrors lib/state.js; ranges follow the official parameter reference.
	const SAMPLING_FIELDS = [
		{ key: "max_tokens", labelKey: "fMaxTokens", start: 0, step: 1, min: 1, max: 2000000 },
		{ key: "temperature", labelKey: "fTemperature", start: 1, step: 0.05, min: 0, max: 2 },
		{ key: "top_p", labelKey: "fTopP", start: 1, step: 0.01, min: 0, max: 1 },
		{ key: "top_k", labelKey: "fTopK", start: 0, step: 1, min: 0, max: 1000 },
		{ key: "min_p", labelKey: "fMinP", start: 0, step: 0.01, min: 0, max: 1 },
		{ key: "top_a", labelKey: "fTopA", start: 0, step: 0.01, min: 0, max: 1 },
		{ key: "frequency_penalty", labelKey: "fFrequency", start: 0, step: 0.05, min: -2, max: 2 },
		{ key: "presence_penalty", labelKey: "fPresence", start: 0, step: 0.05, min: -2, max: 2 },
		{ key: "repetition_penalty", labelKey: "fRepetition", start: 1, step: 0.01, min: 0, max: 2 },
		{ key: "seed", labelKey: "fSeed", start: 0, step: 1, min: 0, max: 9007199254740991 },
		{ key: "top_logprobs", labelKey: "fTopLogprobs", start: 0, step: 1, min: 0, max: 20 },
	];

	const VERBOSITY_VALUES = ["low", "medium", "high", "xhigh", "max"];
	const REASONING_VALUES = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];

	// Canonical display order for reasoning levels, lowest first.
	const EFFORT_ORDER = ["none", "minimal", "low", "medium", "high", "xhigh", "max"];

	/**
	 * Reasoning options for the selected model, from the catalogue entry
	 * OpenRouter serves (`reasoning.supported_efforts`). DeepSeek declares
	 * max/high/low/none, Gemini declares max…minimal — so the list follows the
	 * model instead of one hard-coded set. Without an entry (catalogue not
	 * loaded yet) the generic list is shown until it arrives.
	 */
	function reasoningChoicesFor(entry) {
		if (!entry) return REASONING_VALUES.slice();
		const efforts = Array.isArray(entry.efforts) ? entry.efforts : [];
		return ["off"].concat(EFFORT_ORDER.filter((level) => efforts.indexOf(level) >= 0));
	}

	/** Whether the model declares the `verbosity` request parameter. */
	function modelSupportsVerbosity(entry) {
		if (!entry) return true;
		return Array.isArray(entry.supportedParameters) && entry.supportedParameters.indexOf("verbosity") >= 0;
	}

	/** Verbosity options: `off` plus the documented enum, only when supported. */
	function verbosityChoicesFor(entry) {
		return modelSupportsVerbosity(entry) ? ["off"].concat(VERBOSITY_VALUES) : ["off"];
	}

	/** The effort to fall back to when the stored one is not declared by the model. */
	function fallbackEffortFor(entry) {
		const efforts = entry && Array.isArray(entry.efforts) ? entry.efforts : [];
		return entry && typeof entry.defaultEffort === "string" && efforts.indexOf(entry.defaultEffort) >= 0 ? entry.defaultEffort : "off";
	}
	const TIER_LABEL = { standard: "attrStandard", flex: "attrFlex", priority: "attrPriority", ultrafast: "attrUltrafast" };
		const TIER_TONE = { standard: "dim", flex: "info", priority: "warn", ultrafast: "ok" };

	/**
	 * Attribute badges one provider row prints, in the order OpenRouter's own
	 * provider list shows them. `Standard` stays a plain word (no glyph), which
	 * is the one label the site does not decorate either.
	 */
	function rowTags(row) {
		const tags = [{
			key: "tier",
			label: t(TIER_LABEL[row.tier] || "attrStandard"),
			icon: row.tier === "ultrafast" ? "zap" : "",
			tone: TIER_TONE[row.tier] || "dim",
		}];
		const policy = row.policy || {};
		if (policy.zeroRetention === true) tags.push({ key: "zdr", label: t("attrZDR"), icon: "shieldCheck", tone: "ok" });
		if (policy.retainsPrompts === true) tags.push({ key: "keeping", label: t("attrKeeping"), icon: "shieldHalf", tone: "dim" });
		if (policy.trains === true || policy.trainsOpenRouter === true) tags.push({ key: "training", label: t("attrTraining"), icon: "flask", tone: "warn" });
		if (policy.requiresUserIDs === true) tags.push({ key: "checking", label: t("attrChecking"), icon: "search", tone: "info" });
		if (policy.provisional === true) tags.push({ key: "provisional", label: t("attrProvisional"), icon: "fileClock", tone: "warn" });
		if (row.mode === "byok") tags.push({ key: "byok", label: t("modeByok"), icon: "lock", tone: "dim" });
		else if (row.mode === "restricted") tags.push({ key: "restricted", label: t("modeRestricted"), icon: "circleQuestion", tone: "warn" });
		if (row.available === false) tags.push({ key: "unavailable", label: t("unavailable"), icon: "circleQuestion", tone: "warn" });
		return tags;
	}

	function priceText(value) {
		if (typeof value !== "number" || !isFinite(value)) return "—";
		return "US $" + value.toFixed(value >= 1 ? 2 : 4);
	}

	function latencyText(value) {
		if (typeof value !== "number" || !isFinite(value)) return "—";
		return value >= 1000 ? (value / 1000).toFixed(2) + "s" : Math.round(value) + "ms";
	}

	function throughputText(value) {
		if (typeof value !== "number" || !isFinite(value)) return "—";
		return Math.round(value) + " tok/s";
	}

	function stabilityText(value) {
		if (typeof value !== "number" || !isFinite(value)) return "—";
		return value.toFixed(2) + "%";
	}

	function contextText(value) {
		if (typeof value !== "number" || !isFinite(value) || value <= 0) return "";
		if (value >= 1000000) return (value / 1000000).toFixed(value % 1000000 === 0 ? 0 : 1) + "M";
		if (value >= 1000) return Math.round(value / 1000) + "K";
		return String(value);
	}

	function splitList(text) {
		return String(text || "")
			.split(",")
			.map((entry) => entry.trim())
			.filter((entry, index, all) => entry !== "" && all.indexOf(entry) === index);
	}

	/** Move one entry before another, or to the end when `before` is missing. */
	function reorder(list, from, before) {
		const item = list[from];
		if (item === undefined) return list;
		const rest = list.filter((_, index) => index !== from);
		if (before === undefined || before === null) return rest.concat([item]);
		const at = rest.indexOf(before);
		if (at < 0) return rest.concat([item]);
		return rest.slice(0, at).concat([item], rest.slice(at));
	}

	/**
	 * Stable partition: entries accepted by `selected` come first; both groups
	 * keep their original relative order. Provider tables use it so ticked
	 * providers always sit above unticked ones while drag order still decides
	 * the sequence inside each group (and so what `provider.order` becomes).
	 */
	function selectedFirst(list, selected) {
		const on = [];
		const off = [];
		for (const item of list) (selected(item) ? on : off).push(item);
		return on.concat(off);
	}

	/**
	 * An empty string when the forced request body parses as a JSON object,
	 * otherwise the reason it does not. A body that cannot be parsed would fail
	 * every request on this route, so Save refuses it.
	 */
	function jsonProblem(text) {
		const trimmed = String(text || "").trim();
		if (trimmed === "") return "";
		let parsed;
		try {
			parsed = JSON.parse(trimmed);
		} catch (error) {
			return t("jsonInvalid") + error.message;
		}
		if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
			return t("jsonInvalid") + "expected a JSON object";
		}
		return "";
	}

	/** Build the editable draft from the Host's normalized state. */
	function draftFromState(state) {
		const source = state && typeof state === "object" ? state : {};
		const sampling = normalizeSampling(source.sampling);
		const routing = source.routing && typeof source.routing === "object" ? source.routing : {};
		const perModel = {};
		if (source.perModel && typeof source.perModel === "object") {
			for (const [model, entry] of Object.entries(source.perModel)) {
				if (!entry || typeof entry !== "object") continue;
				perModel[model] = {
					...(Array.isArray(entry.allowed) ? { allowed: entry.allowed.slice() } : {}),
					only: Array.isArray(entry.only) ? entry.only.slice() : [],
					ignore: Array.isArray(entry.ignore) ? entry.ignore.slice() : [],
					order: Array.isArray(entry.order) ? entry.order.slice() : [],
					...(typeof entry.reasoning === "string" ? { reasoning: entry.reasoning } : {}),
					...(entry.sampling && typeof entry.sampling === "object" ? { sampling: normalizeSampling(entry.sampling) } : {}),
					...(entry.filters && typeof entry.filters === "object" ? { filters: normalizeViewFilters(entry.filters) } : {}),
				};
			}
		}
		return {
			region: source.region === "eu" || source.region === "us" ? source.region : "none",
			reasoning: REASONING_VALUES.indexOf(String(source.reasoning)) >= 0 ? String(source.reasoning) : "off",
			filters: normalizeFilters(source.filters),
			routing: {
				// The panel has no strategy control; keeping a stored one would silently
				// sort every request by a setting nobody can see.
				strategy: "auto",
				order: Array.isArray(routing.order) ? routing.order.slice() : [],
				only: Array.isArray(routing.only) ? routing.only.slice() : [],
				ignore: Array.isArray(routing.ignore) ? routing.ignore.slice() : [],
				allowFallbacks: routing.allowFallbacks !== false,
				dataCollection: routing.dataCollection === "deny" ? "deny" : "allow",
				requireParameters: routing.requireParameters === true,
				models: Array.isArray(routing.models) ? routing.models.filter((entry) => typeof entry === "string") : [],
			},
			perModel,
			sampling,
			extraBodyText: typeof source.extraBodyText === "string" ? source.extraBodyText : "",
		};
	}

	/** The per-model entry, created on demand for a mutation. */
	/** The persisted provider filters, with every group ticked by default. */
	function defaultFilters() {
		return {
			retention: { retains: true, zero: true },
			trains: { yes: true, no: true },
			byok: { yes: true, no: true },
			provisional: { yes: true, no: true },
		};
	}

	function normalizeFilters(raw) {
		const base = defaultFilters();
		if (raw === null || typeof raw !== "object") return base;
		const group = (name, keys) => {
			const source = raw[name] && typeof raw[name] === "object" ? raw[name] : {};
			const out = {};
			for (const key of keys) out[key] = typeof source[key] === "boolean" ? source[key] : base[name][key];
			return out;
		};
		return {
			retention: group("retention", ["retains", "zero"]),
			trains: group("trains", ["yes", "no"]),
			byok: group("byok", ["yes", "no"]),
			provisional: group("provisional", ["yes", "no"]),
		};
	}

	/** Every policy filter ticked and no region restriction: nothing is narrowed. */
	function filtersAreOpen(filters, region) {
		if (region !== "none") return false;
		return ["retention", "trains", "byok", "provisional"].every((group) => Object.keys(filters[group] || {}).every((key) => filters[group][key] === true));
	}
	/** The provider slug of one endpoint tag: `google-vertex/global` → `google-vertex`. */
	function slugOf(tag) {
		return String(tag).split("/")[0].toLowerCase();
	}

	/** Every provider slug one model's endpoints belong to, in first-seen order. */
	function uniqueSlugs(tags) {
		const seen = new Set();
		const slugs = [];
		for (const tag of Array.isArray(tags) ? tags : []) {
			const slug = String(tag).split("/")[0].toLowerCase();
			if (slug === "" || seen.has(slug)) continue;
			seen.add(slug);
			slugs.push(slug);
		}
		return slugs;
	}

	/**
	 * The stored per-model entry.
	 *
	 * `allowed` is `null` when the model carries no restriction (every provider
	 * allowed), an array when it does (possibly empty), and the legacy `ignore` /
	 * `only` lists survive only so a document written by an older version can be
	 * migrated once.
	 */
	/** Normalize a sampling object exactly like lib/state.js does. */
	function normalizeSampling(raw) {
		const source = raw && typeof raw === "object" ? raw : {};
		const out = {};
		for (const field of SAMPLING_FIELDS) {
			const entry = source[field.key] && typeof source[field.key] === "object" ? source[field.key] : {};
			out[field.key] = {
				enabled: entry.enabled === true,
				value: typeof entry.value === "number" && isFinite(entry.value) ? entry.value : field.start,
			};
		}
		const verbosity = source.verbosity && typeof source.verbosity === "object" ? source.verbosity : {};
		out.verbosity = {
			enabled: verbosity.enabled === true,
			value: VERBOSITY_VALUES.indexOf(String(verbosity.value)) >= 0 ? String(verbosity.value) : "medium",
		};
		return out;
	}

	/** Normalize a filter bar state (region + the four policy groups). */
	function normalizeViewFilters(raw) {
		const source = raw && typeof raw === "object" ? raw : {};
		const region = source.region === "eu" || source.region === "us" ? source.region : "none";
		return Object.assign({ region }, normalizeFilters(source));
	}

	/**
	 * The stored per-model entry. Besides the allow-list and display order it now
	 * carries that model's own sampling parameters, reasoning level and filter
	 * bar state; absent fields mean "inherit the legacy root-level value".
	 */
	function perModelEntry(draft, model) {
		const stored = draft.perModel && draft.perModel[model];
		return {
			allowed: stored && Array.isArray(stored.allowed) ? stored.allowed : null,
			only: stored && Array.isArray(stored.only) ? stored.only : [],
			ignore: stored && Array.isArray(stored.ignore) ? stored.ignore : [],
			order: stored && Array.isArray(stored.order) ? stored.order : [],
			reasoning: stored && typeof stored.reasoning === "string" ? stored.reasoning : null,
			sampling: stored && stored.sampling && typeof stored.sampling === "object" ? stored.sampling : null,
			filters: stored && stored.filters && typeof stored.filters === "object" ? stored.filters : null,
		};
	}

	/** The sampling object one model's card edits: its own, or the inherited legacy one. */
	function modelSampling(draft, model) {
		const entry = perModelEntry(draft, model);
		return entry.sampling || draft.sampling;
	}

	/** The reasoning level one model's card edits. */
	function modelReasoning(draft, model) {
		const entry = perModelEntry(draft, model);
		return entry.reasoning !== null ? entry.reasoning : draft.reasoning;
	}

	/** The filter bar state one model's card shows (its own, or the legacy root-level one). */
	function modelFilters(draft, model) {
		const entry = perModelEntry(draft, model);
		if (entry.filters) return entry.filters;
		return Object.assign({ region: draft.region }, draft.filters);
	}

	/**
	 * Write one model's configuration. The entry starts from what its card shows
	 * (own or inherited values), the patch is applied on top, and everything is
	 * stored under that model alone.
	 */
	function updatePerModel(draft, model, patch) {
		const entry = perModelEntry(draft, model);
		const base = {
			...(entry.allowed === null ? {} : { allowed: entry.allowed }),
			order: entry.order,
			reasoning: modelReasoning(draft, model),
			sampling: modelSampling(draft, model),
			filters: modelFilters(draft, model),
		};
		const merged = Object.assign({}, base, patch);
		if (merged.allowed === null || merged.allowed === undefined) delete merged.allowed;
		return Object.assign({}, draft, { perModel: Object.assign({}, draft.perModel, { [model]: merged }) });
	}
	// --------------------------------------------------------- settings page --

	function SettingsSection() {
		const [loaded, setLoaded] = useState(false);
		const [snapshot, setSnapshot] = useState(null);
		const [keyDraft, setKeyDraft] = useState("");
		const [baseDraft, setBaseDraft] = useState("");
		const [busy, setBusy] = useState(false);
		const [confirmRemoveKey, setConfirmRemoveKey] = useState(false);
		const [notice, setNotice] = useState({ kind: "idle", text: "" });

		const load = useCallback(() => {
			return getJson("/state").then((payload) => {
				setSnapshot(payload);
				setBaseDraft(String(payload?.state?.baseUrl || ""));
				setLoaded(true);
				return payload;
			});
		}, []);

		useEffect(() => {
			let cancelled = false;
			load().catch((error) => {
				if (cancelled) return;
				setNotice({ kind: "error", text: t("readFailed") + error.message });
				setLoaded(true);
			});
			return () => {
				cancelled = true;
			};
		}, [load]);

		const saveKey = useCallback(() => {
			const value = keyDraft.trim();
			if (value === "") return;
			setBusy(true);
			setNotice({ kind: "idle", text: "" });
			postJson("/key", { value })
				.then((payload) => {
					setKeyDraft("");
					setSnapshot((previous) => Object.assign({}, previous, { key: payload.key }));
					setNotice({ kind: "ok", text: t("saved") });
				})
				.catch((error) => setNotice({ kind: "error", text: t("saveFailed") + error.message }))
				.finally(() => setBusy(false));
		}, [keyDraft]);

		const clearKey = useCallback(() => {
			setBusy(true);
			setNotice({ kind: "idle", text: "" });
			postJson("/key", { clear: true })
				.then((payload) => {
					setSnapshot((previous) => Object.assign({}, previous, { key: payload.key }));
					setNotice({ kind: "ok", text: t("saved") });
				})
				.catch((error) => setNotice({ kind: "error", text: t("saveFailed") + error.message }))
				.finally(() => setBusy(false));
		}, []);

		const saveBase = useCallback(() => {
			setBusy(true);
			setNotice({ kind: "idle", text: "" });
			postJson("/state", { baseUrl: baseDraft.trim() })
				.then((payload) => {
					setSnapshot((previous) => Object.assign({}, previous, { state: payload.state }));
					setNotice({ kind: "ok", text: t("saved") });
				})
				.catch((error) => setNotice({ kind: "error", text: t("saveFailed") + error.message }))
				.finally(() => setBusy(false));
		}, [baseDraft]);

		const key = snapshot && snapshot.key ? snapshot.key : null;
		const status = snapshot && snapshot.status ? snapshot.status : null;
		const fromEnvironment = !!(key && key.source === "environment");
		const storedKey = !!(key && key.configured === true && !fromEnvironment);

		let keyState = t("keyNotConfigured");
		if (fromEnvironment) keyState = t("keyEnvSource");
		else if (storedKey) keyState = t("keyConfigured");

		return h("div", { style: { maxWidth: "760px" } },
			h(StyleTag, null),
			h("p", { className: "dsh-or-note" }, t("seeComposer")),
			!loaded ? h("p", { className: "dsh-or-note" }, t("loading")) : null,

			h("div", { className: "dsh-or-section" },
				h("p", { className: "dsh-or-sectionHead" }, t("keyTitle")),
				h("p", { className: "dsh-or-note" }, keyState),
				h("div", { className: "dsh-or-inline" },
					h("input", {
						className: "dsh-or-input",
						style: { flex: "1 1 320px" },
						type: "password",
						autoComplete: "new-password",
						placeholder: t("keyPlaceholder"),
						value: keyDraft,
						onChange: (event) => setKeyDraft(event.target.value),
					}),
					h("button", {
						className: "dsh-or-btn dsh-or-btnPrimary",
						disabled: busy || keyDraft.trim() === "",
						onClick: saveKey,
					}, t("keySave")),
					storedKey && !confirmRemoveKey
						? h("button", { className: "dsh-or-btn", disabled: busy, onClick: () => setConfirmRemoveKey(true) }, t("keyClear"))
						: null,
				),
				storedKey && confirmRemoveKey
					? h("div", { className: "dsh-or-confirm", style: { marginTop: "8px" } },
						h("span", null, t("removeConfirm")),
						h("span", { className: "dsh-or-grow" }),
						h("button", { type: "button", className: "dsh-or-btn", onClick: () => setConfirmRemoveKey(false) }, t("confirmNo")),
						h("button", { type: "button", className: "dsh-or-btn dsh-or-btnPrimary", disabled: busy, onClick: () => { setConfirmRemoveKey(false); clearKey(); } }, t("confirmYes")))
					: null,
				key && key.masked && !fromEnvironment ? h("p", { className: "dsh-or-mono", style: { marginTop: "6px" } }, "•••• " + String(key.masked)) : null,
				key && key.ref ? h("p", { className: "dsh-or-mono" }, t("keyEnv") + String(key.ref)) : null,
			),

			h("div", { className: "dsh-or-section" },
				h("p", { className: "dsh-or-sectionHead" }, t("baseTitle")),
				h("div", { className: "dsh-or-inline" },
					h("input", {
						className: "dsh-or-input",
						style: { flex: "1 1 320px" },
						type: "text",
						placeholder: t("basePlaceholder"),
						value: baseDraft,
						onChange: (event) => setBaseDraft(event.target.value),
					}),
					h("button", { className: "dsh-or-btn", disabled: busy, onClick: saveBase }, t("save")),
				),
				h("p", { className: "dsh-or-hint" }, t("baseHint")),
			),

			status
				? h("div", { className: "dsh-or-section" },
					h("p", { className: "dsh-or-sectionHead" }, t("statusTitle")),
					status.registered === true
						? h("p", { className: "dsh-or-ok" }, t("registered") + String(status.provider || ""))
						: h("p", { className: "dsh-or-warn" }, t("notRegistered") + String(status.reason || "")),
					status.registered === true && status.reason
						? h("p", { className: "dsh-or-note", style: { marginTop: "6px" } }, String(status.reason))
						: null,
					snapshot.stateFile ? h("p", { className: "dsh-or-mono", style: { marginTop: "6px" } }, t("stateFile") + String(snapshot.stateFile)) : null,
				)
				: null,

			notice.kind === "ok"
				? h("p", { className: "dsh-or-ok" }, notice.text)
				: notice.kind === "error"
					? h("div", { className: "dsh-or-inline" },
						h("p", { className: "dsh-or-bad", style: { margin: 0 } }, notice.text),
						h("button", { type: "button", className: "dsh-or-btn", onClick: () => { setNotice({ kind: "idle", text: "" }); load().catch((error) => setNotice({ kind: "error", text: t("readFailed") + error.message })); } }, t("retry")))
					: null,
		);
	}

	// ------------------------------------------------------ panel: sections --

	function JsonSection({ draft, setDraft }) {
		const problem = jsonProblem(draft.extraBodyText);
		const format = () => {
			try {
				const parsed = JSON.parse(draft.extraBodyText);
				setDraft((previous) => Object.assign({}, previous, { extraBodyText: JSON.stringify(parsed, null, 2) }));
			} catch (_error) {
				// Leave unparsable text alone; the error line explains why.
			}
		};
		return h("div", { className: "dsh-or-sec" },
			h("div", { className: "dsh-or-secHead" },
				h("span", { className: "dsh-or-dots" }),
				h("span", null, t("jsonTitle")),
				h("span", { className: "dsh-or-grow" }),
				h("button", { type: "button", className: "dsh-or-btn", onClick: format }, t("jsonFormat")),
			),
			h("div", { className: "dsh-or-secBody" },
				h("textarea", {
					className: "dsh-or-textarea",
					spellCheck: false,
					placeholder: '{\n  "provider": { "sort": "throughput", "max_price": { "prompt": "2" } }\n}',
					value: draft.extraBodyText,
					onChange: (event) => setDraft((previous) => Object.assign({}, previous, { extraBodyText: event.target.value })),
				}),
				problem === "" ? h("p", { className: "dsh-or-hint", style: { marginTop: "6px" } }, t("jsonHint")) : h("p", { className: "dsh-or-bad", style: { marginTop: "6px" } }, problem),
			),
		);
	}

	/**
	 * Sampling parameters of one model's card: reasoning level, verbosity and the
	 * numeric knobs. Everything here is stored under that model alone.
	 */
	function SamplingSection({ draft, setDraft, model, catalog }) {
		const modelEntry = Array.isArray(catalog) ? catalog.find((candidate) => candidate && candidate.id === model) : undefined;
		const reasoningChoices = reasoningChoicesFor(modelEntry);
		const verbosityChoices = verbosityChoicesFor(modelEntry);
		const verbositySupported = modelSupportsVerbosity(modelEntry);
		const sampling = modelSampling(draft, model);
		const reasoningValue = modelReasoning(draft, model);
		// A legacy value the model does not declare is shown as "Not sent" (the
		// request builder clamps it the same way).
		const shownReasoning = reasoningChoices.indexOf(reasoningValue) >= 0 ? reasoningValue : "off";

		// The number inputs keep the typed text: Chromium reports "" for a
		// half-typed "0." or "-", so a value round-trip would rewrite 0.7 as 7.
		const [raw, setRaw] = useState(() => {
			const initial = {};
			for (const field of SAMPLING_FIELDS) {
				const entry = sampling[field.key];
				initial[field.key] = String(entry && typeof entry.value === "number" ? entry.value : field.start);
			}
			return initial;
		});
		const setField = (key, patch) => {
			setDraft((previous) => {
				const current = modelSampling(previous, model);
				const next = Object.assign({}, current);
				next[key] = Object.assign({}, current[key], patch);
				return updatePerModel(previous, model, { sampling: next });
			});
		};
		const setReasoning = (key) => setDraft((previous) => updatePerModel(previous, model, { reasoning: key }));
		return h("div", { className: "dsh-or-cardSec" },
			h("div", { className: "dsh-or-cardHead" }, t("samplingTitle")),
			// The route advertises a single "Configured" reasoning level; the real
			// level is this control, which is what this model's requests send.
			h("div", { className: "dsh-or-samplingRow" },
				h("span", null),
				h("span", { className: "dsh-or-mname" }, t("reasoningLabel")),
				h(ChoiceTabs, {
					label: t("reasoningLabel"),
					value: shownReasoning,
					options: reasoningChoices.map((value) => ({ key: value, label: value === "off" ? t("reasoningOff") : value })),
					onChange: setReasoning,
				})),
			reasoningChoices.length <= 1
				? h("p", { className: "dsh-or-hint dsh-or-samplingHint" }, t("reasoningUnsupported"))
				: h("p", { className: "dsh-or-hint dsh-or-samplingHint" }, t("reasoningHint")),
			h("div", { className: "dsh-or-samplingRow" },
				h("span", null),
				h("span", { className: "dsh-or-mname" }, t("verbosityLabel")),
				verbositySupported
					? h(ChoiceTabs, {
						label: t("verbosityLabel"),
						value: sampling.verbosity && sampling.verbosity.enabled ? sampling.verbosity.value : "off",
						options: verbosityChoices.map((value) => ({ key: value, label: value === "off" ? t("verbosityOff") : value })),
						onChange: (key) => setField("verbosity", key === "off" ? { enabled: false } : { enabled: true, value: key }),
					})
					: h("span", { className: "dsh-or-hint" }, t("verbosityUnsupported"))),
			h("div", { className: "dsh-or-samplingGrid" },
				SAMPLING_FIELDS.map((field) => {
					const entry = sampling[field.key] || { enabled: false, value: field.start };
					return h("div", { key: field.key, className: "dsh-or-samplingRow" },
						h(TapCheck, {
							label: t(field.labelKey),
							checked: entry.enabled === true,
							onChange: (enabled) => setField(field.key, { enabled }),
						}),
						h("span", { className: "dsh-or-mname" }, t(field.labelKey)),
						h("input", {
							className: "dsh-or-input",
							style: { maxWidth: "110px" },
							type: "number",
							step: field.step,
							min: field.min,
							max: field.max,
							value: raw[field.key] === undefined ? String(entry.value) : raw[field.key],
							disabled: entry.enabled !== true,
							onChange: (event) => {
								const text = event.target.value;
								setRaw((previous) => Object.assign({}, previous, { [field.key]: text }));
								const parsed = Number(text);
								if (String(text).trim() !== "" && Number.isFinite(parsed)) setField(field.key, { value: parsed });
							},
						}));
				})),
		);
	}

	/** One provider table for one model. */
	function ProviderTable({ model, rows, allTags, error, draft, setDraft, drag, setDrag, onRetry }) {
		const entry = perModelEntry(draft, model);
		const orderKey = entry.order.join("|");
		const allTagList = Array.isArray(allTags) ? allTags : [];
		const universeKey = allTagList.join("|");

		/**
		 * Which provider slugs are allowed for this model.
		 *
		 * `allowed === null` means "no restriction"; an older saved document may
		 * carry only a deny list, which is migrated here (once) by inverting it.
		 */
		const allowedSet = useMemo(() => {
			if (entry.allowed !== null) return new Set(entry.allowed);
			const denied = new Set(uniqueSlugs(entry.ignore.length > 0 ? entry.ignore : entry.only));
			if (denied.size === 0) return new Set(allTagList);
			return new Set(allTagList.filter((tag) => !denied.has(slugOf(tag))));
		}, [entry.allowed, entry.ignore.join("|"), entry.only.join("|"), universeKey]);

		// A document written before the allow-list existed carries only a deny
		// list; turn it into the allow-list once so the intent survives the next
		// save instead of silently re-allowing everything.
		useEffect(() => {
			if (entry.allowed !== null || allTagList.length === 0) return;
			if (entry.ignore.length === 0 && entry.only.length === 0) return;
			const denied = new Set(uniqueSlugs(entry.ignore.length > 0 ? entry.ignore : entry.only));
			const kept = allTagList.filter((tag) => !denied.has(slugOf(tag)));
			// An older deny list that excluded every provider cannot be honoured by
			// OpenRouter ("All providers have been ignored"); recover it as "all
			// allowed" instead of carrying an impossible selection forward.
			const nextAllowed = kept.length === 0 || kept.length === allTagList.length ? null : kept;
			setDraft((previous) => {
				const stored = perModelEntry(previous, model);
				if (stored.allowed !== null) return previous;
				return updatePerModel(previous, model, { allowed: nextAllowed });
			});
		}, [model, universeKey, entry.allowed, entry.ignore.join("|"), entry.only.join("|")]);

		const ordered = useMemo(() => {
			// `rows` is null while the provider list loads, and this memo runs before
			// the guards below; reading it unguarded threw during render and took the
			// whole application root down with it.
			const list = Array.isArray(rows) ? rows : [];
			const head = [];
			const byTag = new Map(list.map((row) => [row.tag, row]));
			for (const tag of entry.order) {
				const row = byTag.get(tag);
				if (row !== undefined) head.push(row);
			}
			const headTags = new Set(head.map((row) => row.tag));
			const rest = list.filter((row) => !headTags.has(row.tag));
			// Ticked (allowed) providers always stay above unticked ones. The
			// arranged order decides the sequence inside each group; this is also
			// the order the wire uses for provider.order (ticked providers only).
			return selectedFirst(head.concat(rest), (row) => allowedSet.has(row.tag));
		}, [rows, orderKey, allowedSet]);

		/**
		 * Switch one provider on or off for this model.
		 *
		 * The stored value is the allow-list itself: every provider allowed is
		 * stored as "no restriction" (null) so nothing is sent, a strict subset is
		 * stored as its slugs, and an empty list is kept so the panel can warn.
		 */
		const toggleProvider = (tag) => {
			setDraft((previous) => {
				const stored = perModelEntry(previous, model);
				const set = stored.allowed === null
					? new Set(allTagList)
					: new Set(stored.allowed);
				if (set.has(tag)) {
					// OpenRouter cannot route a model with no endpoint at all, so the
					// last allowed switch stays on.
					if (set.size <= 1) return previous;
					set.delete(tag);
				} else {
					set.add(tag);
				}
				const nextAllowed = set.size === allTagList.length
					? null
					: allTagList.filter((entryTag) => set.has(entryTag));
				return updatePerModel(previous, model, { allowed: nextAllowed });
			});
		};

		const dropOn = (targetTag) => {
			if (drag === null || drag.kind !== "provider" || drag.model !== model) return;
			setDraft((previous) => {
				const stored = perModelEntry(previous, model);
				// Build the order from every endpoint of the model, so a row the
				// current filters hide keeps its place in the saved order.
				const base = stored.order.slice();
				for (const tag of Array.isArray(allTags) ? allTags : []) if (base.indexOf(tag) < 0) base.push(tag);
				const from = base.indexOf(drag.tag);
				if (from < 0) return previous;
				// Rearrange the list as it is shown: ticked providers first, then
				// unticked ones. Dropping a row moves it before the target; the
				// stable partition afterwards keeps ticked providers above unticked
				// ones, so a dragged ticked provider stops at the bottom of the
				// ticked group when dropped on an unticked row (and vice versa).
				const shown = selectedFirst(base, (tag) => allowedSet.has(tag));
				const at = shown.indexOf(drag.tag);
				if (at < 0) return previous;
				const next = selectedFirst(reorder(shown, at, targetTag), (tag) => allowedSet.has(tag));
				return updatePerModel(previous, model, { order: next });
			});
			setDrag(null);
		};

		if (error) return h("p", { className: "dsh-or-bad" }, t("providersError") + error);
		if (rows === null) return h("p", { className: "dsh-or-hint" }, t("providersLoading"));
		if (rows.length === 0) {
			// "No provider information" is a real answer (the model page does not expose endpoints), so offer a forced retry instead of a dead end.
			return h("div", null,
				h("p", { className: "dsh-or-hint", style: { margin: "0 0 6px" } }, t("providersNone")),
				h("button", { type: "button", className: "dsh-or-btn", onClick: () => onRetry && onRetry() }, "↺ " + t("retry")));
		}

		return h("div", null,
			h("p", { className: "dsh-or-hint", style: { margin: "0 0 4px" } }, t("allowHint")),
			allowedSet.size === 0 ? h("p", { className: "dsh-or-warn", style: { margin: "0 0 6px" } }, t("noneAllowed")) : null,
			h("div", { style: { overflowX: "auto" } },
			h("table", { className: "dsh-or-ptable" },
				// Fixed widths keep every model's table on the same column grid, so
				// two expanded models line up with each other and with their own
				// header instead of re-flowing around their content.
				h("colgroup", null, [
					{ key: "check", width: 34 },
					{ key: "provider", width: 0 },
					{ key: "input", width: 92 },
					{ key: "output", width: 92 },
					{ key: "cache", width: 108 },
					{ key: "audio", width: 108 },
					{ key: "latency", width: 74 },
					{ key: "throughput", width: 86 },
					{ key: "stability", width: 78 },
				].map((column) => h("col", { key: column.key, style: column.width > 0 ? { width: column.width + "px" } : undefined }))),
				h("thead", null,
					h("tr", null,
						h("th", null, ""),
						h("th", null, t("colProvider")),
						h("th", { className: "dsh-or-num" }, t("colInput")),
						h("th", { className: "dsh-or-num" }, t("colOutput")),
						h("th", { className: "dsh-or-num" }, t("colCacheRead")),
						h("th", { className: "dsh-or-num" }, t("colAudioCache")),
						h("th", { className: "dsh-or-num" }, t("colLatency")),
						h("th", { className: "dsh-or-num" }, t("colThroughput")),
						h("th", { className: "dsh-or-num" }, t("colStability")),
					)),
				h("tbody", null,
					ordered.map((row) => {
						const unavailable = row.available === false;
						const dragging = drag !== null && drag.kind === "provider" && drag.model === model && drag.tag === row.tag;
						return h("tr", {
							key: row.tag || row.provider,
							draggable: true,
							"data-dragging": dragging ? "true" : "false",
							"data-unavailable": unavailable ? "true" : "false",
							onDragStart: (event) => {
								event.dataTransfer.effectAllowed = "move";
								try {
									event.dataTransfer.setData("text/plain", row.tag);
								} catch (_error) {
									// Some engines refuse programmatic data; the store carries it.
								}
								setDrag({ kind: "provider", model, tag: row.tag });
							},
							onDragOver: (event) => {
								if (drag === null || drag.kind !== "provider" || drag.model !== model) return;
								event.preventDefault();
								event.currentTarget.setAttribute("data-over", "true");
							},
							onDragLeave: (event) => event.currentTarget.removeAttribute("data-over"),
							onDrop: (event) => {
								event.preventDefault();
								event.currentTarget.removeAttribute("data-over");
								dropOn(row.tag);
							},
							onDragEnd: () => setDrag(null),
						},
							h("td", { style: { padding: "0" } }, h(TapCheck, {
								label: row.provider,
								title: t("allowColumn"),
								disabled: unavailable,
								checked: allowedSet.has(row.tag),
								onChange: () => toggleProvider(row.tag),
							})),
							h("td", { className: "dsh-or-provider" }, h("div", { className: "dsh-or-pname" },
								h("span", { className: "dsh-or-providerName", title: row.provider }, row.provider),
								h("span", { className: "dsh-or-tags" }, rowTags(row).map((tag) => h("span", {
									key: tag.key,
									className: "dsh-or-tag",
									"data-tone": tag.tone,
									title: tag.label,
								}, tag.icon === "" ? null : h(Icon, { name: tag.icon, size: 11 }), tag.label))),
							)),
							h("td", { className: "dsh-or-num" }, priceText(row.promptPrice)),
							h("td", { className: "dsh-or-num" }, priceText(row.completionPrice)),
							h("td", { className: "dsh-or-num" }, priceText(row.cacheReadPrice)),
							h("td", { className: "dsh-or-num" }, priceText(row.audioCachePrice)),
							h("td", { className: "dsh-or-num" }, latencyText(row.latency)),
							h("td", { className: "dsh-or-num" }, throughputText(row.throughput)),
							h("td", { className: "dsh-or-num" }, stabilityText(row.uptime)),
						);
					}),
				),
			),
			),
		);
	}

	/** Region radio + policy filters of one model card. */
	function FilterBar({ view, onToggle, onRegion }) {
		const group = (groupKey, label, options) => h("div", { className: "dsh-or-fgroup" },
			h("span", { className: "dsh-or-groupLabel" }, label),
			h(ChoiceTabs, {
				multiple: true,
				label,
				value: view[groupKey],
				options,
				onChange: (key) => onToggle(groupKey, key),
			}));

		const regionOptions = [
			{ key: "none", label: t("regionNone") },
			{ key: "eu", label: t("regionEu") },
			{ key: "us", label: t("regionUs") },
		];

		return h("div", { className: "dsh-or-filterbar" },
			h("div", { className: "dsh-or-frow" },
				h("span", { className: "dsh-or-groupLabel" }, t("regionLabel")),
				h(ChoiceTabs, {
					label: t("regionLabel"),
					value: view.region,
					options: regionOptions,
					onChange: onRegion,
				}),
				h("span", { className: "dsh-or-hint" }, t("regionHint")),
			),
			h("div", { className: "dsh-or-frow" },
				group("retention", t("retention"), [
					{ key: "retains", label: t("retainPrompts") },
					{ key: "zero", label: t("zeroRetention") },
				]),
				group("trains", t("trains"), [{ key: "yes", label: t("yes") }, { key: "no", label: t("no") }]),
				group("byok", t("byok"), [{ key: "yes", label: t("yes") }, { key: "no", label: t("no") }]),
				group("provisional", t("provisional"), [{ key: "yes", label: t("yes") }, { key: "no", label: t("no") }]),
			),
		);
	}

	/** Whether one provider row survives the current filters. */
	function rowPasses(row, region, filters) {
		if (region !== "none") {
			if (row.residency !== region) return false;
		}
		const policy = row.policy || {};
		const known = (value) => value !== null && value !== undefined;
		const retention = { retains: filters.retention.retains, zero: filters.retention.zero };
		if (!(retention.retains && retention.zero)) {
			if (known(policy.retainsPrompts) || known(policy.zeroRetention)) {
				const hit = (retention.retains && policy.retainsPrompts === true)
					|| (retention.zero && policy.zeroRetention === true);
				if (!hit) return false;
			}
		}
		const triple = (group, value) => {
			if (group.yes && group.no) return true;
			if (!group.yes && !group.no) return false;
			if (!known(value)) return true;
			return group.yes ? value === true : value === false;
		};
		if (!triple(filters.trains, policy.trains)) return false;
		if (!triple(filters.byok, row.mode === "byok" ? true : row.mode === "public" ? false : null)) return false;
		if (!triple(filters.provisional, policy.provisional)) return false;
		return true;
	}

	function ModelSelectSection({ draft, setDraft, catalog, source, error, onRefresh, refreshing, providerRows, onLoadProviders, drag, setDrag }) {
		const [search, setSearch] = useState("");
		const [expanded, setExpanded] = useState([]);
		const [limit, setLimit] = useState(TAIL_LIMIT_STEP);

		/**
		 * Change one model card's filter bar state (its own copy, stored in the
		 * document). The filters also narrow that model's allow-list to the
		 * endpoints that still pass, so "everything allowed + EU only" travels as
		 * the EU endpoints. Other models are untouched.
		 */
		const changeModelView = (model, mutate) => {
			setDraft((previous) => {
				const view = modelFilters(previous, model);
				const nextView = mutate(view);
				const rows = providerRows[model];
				const stored = perModelEntry(previous, model);
				let allowed = stored.allowed;
				if (Array.isArray(rows) && rows.length > 0) {
					const allTags = rows.map((row) => row.tag);
					const passing = rows.filter((row) => rowPasses(row, nextView.region, nextView)).map((row) => row.tag);
					const selected = stored.allowed === null ? allTags : stored.allowed;
					const kept = selected.filter((tag) => passing.indexOf(tag) >= 0);
					allowed = kept.length === allTags.length ? null : kept;
				}
				return updatePerModel(previous, model, { filters: nextView, allowed });
			});
		};

		const toggleModelFilter = (model, group, key) => changeModelView(model, (view) => Object.assign({}, view, {
			[group]: Object.assign({}, view[group], { [key]: !view[group][key] }),
		}));

		const setModelRegion = (model, region) => changeModelView(model, (view) => Object.assign({}, view, { region }));

		const selected = draft.routing.models;
		const catalogById = useMemo(() => {
			const map = new Map();
			for (const model of catalog) map.set(model.id, model);
			return map;
		}, [catalog]);

		const needle = search.trim().toLowerCase();
		const matches = useCallback((model) => needle === "" || model.id.toLowerCase().indexOf(needle) >= 0 || String(model.name || "").toLowerCase().indexOf(needle) >= 0, [needle]);

		const selectedModels = selected.map((id) => catalogById.get(id) || { id, name: id }).filter(matches);
		const tail = catalog.filter((model) => selected.indexOf(model.id) < 0 && matches(model));
		const shownTail = needle === "" ? tail.slice(0, limit) : tail.slice(0, 120);

		const toggleExpand = (id) => {
			const open = expanded.indexOf(id) >= 0;
			if (!open) onLoadProviders(id);
			setExpanded((previous) => (previous.indexOf(id) >= 0 ? previous.filter((entry) => entry !== id) : previous.concat([id])));
		};

		const toggleModel = (id) => {
			setDraft((previous) => {
				const list = previous.routing.models;
				const next = list.indexOf(id) >= 0 ? list.filter((entry) => entry !== id) : list.concat([id]);
				return Object.assign({}, previous, { routing: Object.assign({}, previous.routing, { models: next }) });
			});
			setExpanded((previous) => (previous.indexOf(id) >= 0 ? previous : previous.concat([id])));
			onLoadProviders(id);
		};

		const dropOn = (targetId) => {
			if (drag === null || drag.kind !== "model") return;
			if (selected.indexOf(drag.id) < 0) return;
			setDraft((previous) => {
				const list = previous.routing.models;
				const from = list.indexOf(drag.id);
				if (from < 0) return previous;
				const next = reorder(list, from, targetId);
				return Object.assign({}, previous, { routing: Object.assign({}, previous.routing, { models: next }) });
			});
			setDrag(null);
		};

		const policyKnown = useMemo(() => {
			for (const rows of Object.values(providerRows)) {
				if (!Array.isArray(rows)) continue;
				if (rows.some((row) => row.policy && row.policy.source !== "unknown")) return true;
			}
			return false;
		}, [providerRows]);

		const sourceLabel = source === "cache" ? t("modelsSourceCache") : source === "seed" ? t("modelsSourceSeed") : t("modelsSourceLive");

		const renderModelRow = (model, isSelected) => {
			const open = expanded.indexOf(model.id) >= 0;
			const dragging = drag !== null && drag.kind === "model" && drag.id === model.id;
			const stored = providerRows[model.id];
			const allRows = Array.isArray(stored) ? stored : null;
			const view = modelFilters(draft, model.id);
			const visible = allRows === null ? null : allRows.filter((row) => rowPasses(row, view.region, view));
			return h("div", { key: model.id },
				h("div", {
					className: "dsh-or-mrow",
					"data-drag": isSelected ? "1" : "0",
					"data-dragging": dragging ? "true" : "false",
					draggable: isSelected,
					onDragStart: (event) => {
						if (!isSelected) return;
						event.dataTransfer.effectAllowed = "move";
						try {
							event.dataTransfer.setData("text/plain", model.id);
						} catch (_error) {
							// The store carries the drag identity.
						}
						setDrag({ kind: "model", id: model.id });
					},
					onDragOver: (event) => {
						if (drag === null || drag.kind !== "model") return;
						event.preventDefault();
						event.currentTarget.setAttribute("data-over", "true");
					},
					onDragLeave: (event) => event.currentTarget.removeAttribute("data-over"),
					onDrop: (event) => {
						event.preventDefault();
						event.currentTarget.removeAttribute("data-over");
						dropOn(model.id);
					},
					onDragEnd: () => setDrag(null),
				},
					h("button", {
						type: "button",
						className: "dsh-or-caret",
						"aria-expanded": open ? "true" : "false",
						"aria-label": model.id,
						onMouseDown: (event) => event.stopPropagation(),
						onClick: () => toggleExpand(model.id),
					}, h(Icon, { name: open ? "chevronDown" : "chevronRight", size: 12 })),
					h(TapCheck, {
						label: model.id,
						checked: isSelected,
						onChange: () => toggleModel(model.id),
					}),
					h("span", { className: "dsh-or-mname", title: model.id },
						(model.name || model.id) + " ",
						h("code", null, "(" + model.id + ")")),
					model.contextWindow ? h("span", { className: "dsh-or-meta" }, contextText(model.contextWindow)) : null,
				),
				open
					? h("div", { className: "dsh-or-expand" },
						h(SamplingSection, { draft, setDraft, model: model.id, catalog }),
						h(FilterBar, {
							view,
							onToggle: (group, key) => toggleModelFilter(model.id, group, key),
							onRegion: (region) => setModelRegion(model.id, region),
						}),
						h(ProviderTable, {
							model: model.id,
							rows: visible,
							allTags: allRows === null ? [] : allRows.map((row) => row.tag),
							error: stored && stored.error ? stored.error : "",
							draft,
							setDraft,
							drag,
							setDrag,
							onRetry: () => onLoadProviders(model.id, true),
						}))
					: null,
			);
		};

		return h("div", { className: "dsh-or-sec" },
			h("div", { className: "dsh-or-secHead" },
				h("span", { className: "dsh-or-dots" }),
				h("span", null, t("modelsTitle")),
				h("span", { className: "dsh-or-meta" }, t("selectedCount") + selected.length + " · " + sourceLabel),
				h("span", { className: "dsh-or-grow" }),
				h("button", { type: "button", className: "dsh-or-btn", onClick: onRefresh, disabled: refreshing === true, title: t("refreshAllHint") }, "↺ " + (refreshing === true ? t("refreshing") : t("refresh"))),
			),
			h("div", { className: "dsh-or-secBody" },
				h("p", { className: "dsh-or-hint", style: { marginBottom: "6px" } }, t("modelsHint")),
				error ? h("p", { className: "dsh-or-bad", style: { marginBottom: "6px" } }, error) : null,
				h("div", { className: "dsh-or-inline", style: { marginBottom: "8px" } },
					h("input", {
						className: "dsh-or-input dsh-or-search",
						type: "search",
						placeholder: t("search"),
						value: search,
						onChange: (event) => setSearch(event.target.value),
					})),
				draft.routing.only.length > 0 || draft.routing.ignore.length > 0
					? h("div", { className: "dsh-or-warn", style: { display: "flex", alignItems: "center", gap: "8px" } },
						h("span", { style: { flex: "1 1 auto" } }, t("legacyLimits")),
						h("button", {
							type: "button",
							className: "dsh-or-btn",
							onClick: () => setDraft((previous) => Object.assign({}, previous, {
								routing: Object.assign({}, previous.routing, { only: [], ignore: [] }),
							})),
						}, t("clear")))
					: null,
				selected.length === 0 && shownTail.length === 0
					? h("p", { className: "dsh-or-hint" }, t("noMatch"))
					: h("div", { className: "dsh-or-list" },
						selectedModels.map((model) => renderModelRow(model, true)),
						shownTail.map((model) => renderModelRow(model, false)),
						needle === "" && tail.length > shownTail.length
							? h("button", {
								type: "button",
								className: "dsh-or-btn",
								style: { marginTop: "6px" },
								onClick: () => setLimit(limit + TAIL_LIMIT_STEP),
							}, t("showMore") + " (" + (tail.length - shownTail.length) + ")")
							: null,
					),
				policyKnown ? null : h("p", { className: "dsh-or-hint", style: { marginTop: "6px" } }, t("policyUnknownHint")),
			),
		);
	}

	// -------------------------------------------------------------- the panel --

	function OpenRouterPanel() {
		const [draft, setDraft] = useState(null);
		const [baseline, setBaseline] = useState(null);
		const [meta, setMeta] = useState(null);
		const [catalog, setCatalog] = useState([]);
		const [source, setSource] = useState("");
		const [catalogError, setCatalogError] = useState("");
		const [providerRows, setProviderRows] = useState({});
		const [busy, setBusy] = useState(false);
		const [confirmClose, setConfirmClose] = useState(false);
		const [notice, setNotice] = useState({ kind: "idle", text: "" });
		const [drag, setDrag] = useState(null);
		const [preview, setPreview] = useState({ text: "", error: "" });
		const [lastServed, setLastServed] = useState(null);
		const [refreshing, setRefreshing] = useState(false);
		const cardRef = useRef(null);
		const fileRef = useRef(null);
		const inflight = useRef(new Set());

		const adopt = useCallback((payload) => {
			setLastServed(payload && payload.last ? payload.last : null);
			const next = draftFromState(payload && payload.state);
			setDraft(next);
			setBaseline(JSON.stringify(next));
			setMeta(payload || null);
			return next;
		}, []);

		const loadState = useCallback(() => getJson("/state").then(adopt), [adopt]);

		const loadModels = useCallback((force) => {
			return (force ? postJson("/refresh", {}) : getJson("/models"))
				.then((payload) => {
					setCatalog(Array.isArray(payload.models) ? payload.models : []);
					setSource(String(payload.source || ""));
					setCatalogError(String(payload.error || ""));
				})
				.catch((failure) => {
					setCatalog([]);
					setSource("seed");
					setCatalogError(failure.message);
				});
		}, []);

		/**
		 * Load one model's endpoint rows.
		 *
		 * `force` bypasses both the panel cache and the Host cache, which is what
		 * the refresh button needs: a model that came back empty stays empty
		 * forever otherwise.
		 */
		const loadProviders = useCallback((model, force) => {
			if (model === undefined || model === "") return Promise.resolve();
			const stored = providerRows[model];
			if (force !== true && stored !== undefined && !(stored && stored.error)) return Promise.resolve();
			if (inflight.current.has(model)) return Promise.resolve();
			inflight.current.add(model);
			setProviderRows((previous) => Object.assign({}, previous, { [model]: null }));
			return getJson("/providers?model=" + encodeURIComponent(model) + (force === true ? "&force=1" : ""))
				.then((payload) => {
					setProviderRows((previous) => Object.assign({}, previous, { [model]: Array.isArray(payload.rows) ? payload.rows : [] }));
				})
				.catch((failure) => {
					setProviderRows((previous) => Object.assign({}, previous, { [model]: [], error: failure.message }));
				})
				.finally(() => {
					inflight.current.delete(model);
				});
		}, [providerRows]);

		/**
		 * Refresh everything: the catalogue, and the endpoint rows (with their
		 * policies and regions) of every model the panel has opened. Unsaved edits
		 * stay untouched — only server-side data is refetched.
		 */
		const refreshAll = useCallback(() => {
			const models = Object.keys(providerRows).filter((model) => providerRows[model] !== undefined);
			inflight.current.clear();
			setRefreshing(true);
			setProviderRows({});
			return loadModels(true)
				.catch(() => {})
				.finally(() => {
					Promise.all(models.map((model) => loadProviders(model, true)))
						.finally(() => setRefreshing(false));
				});
		}, [loadProviders, loadModels, providerRows]);

		const initialise = useCallback(() => {
			setBusy(true);
			setNotice({ kind: "idle", text: "" });
			return loadState()
				.catch((failure) => setNotice({ kind: "error", text: t("readFailed") + failure.message }))
				.finally(() => setBusy(false));
		}, [loadState]);

		useEffect(() => {
			initialise();
			loadModels(false);
		}, [initialise, loadModels]);

		useEffect(() => {
			const node = cardRef.current;
			if (node && typeof node.focus === "function") {
				try {
					node.focus({ preventScroll: true });
				} catch (_error) {
					// Older engines ignore the options object.
				}
			}
		}, []);

		// Rebuild the read-only request preview shortly after any edit, so the JSON
		// always matches what the panel would send.
		useEffect(() => {
			if (draft === null) return undefined;
			const timer = setTimeout(() => {
				postJson("/preview", { state: draft })
					.then((payload) => setPreview({ text: JSON.stringify(payload.body, null, 2), error: "" }))
					.catch((failure) => setPreview({ text: "", error: failure.message }));
			}, 350);
			return () => clearTimeout(timer);
		}, [draft]);

		// Keep every model card's reasoning level and verbosity in line with that
		// model's declared capabilities: a stored level the model does not declare
		// falls back to its default effort, and verbosity is switched off for a
		// model that does not accept the parameter. Only per-model entries are
		// touched; a card that still inherits the legacy root values is clamped by
		// the request builder instead.
		const draftPerModelKey = draft === null ? "" : JSON.stringify(draft.perModel || {});
		useEffect(() => {
			if (!Array.isArray(catalog) || catalog.length === 0) return;
			setDraft((previous) => {
				if (previous === null) return previous;
				let changed = false;
				const perModel = Object.assign({}, previous.perModel);
				for (const [model, entry] of Object.entries(perModel)) {
					const info = catalog.find((candidate) => candidate && candidate.id === model);
					if (info === undefined || entry === null || typeof entry !== "object") continue;
					let next = entry;
					if (typeof entry.reasoning === "string" && reasoningChoicesFor(info).indexOf(entry.reasoning) < 0) {
						next = Object.assign({}, next, { reasoning: fallbackEffortFor(info) });
					}
					const verbosity = next.sampling && next.sampling.verbosity;
					if (verbosity && verbosity.enabled === true && !modelSupportsVerbosity(info)) {
						next = Object.assign({}, next, {
							sampling: Object.assign({}, next.sampling, { verbosity: Object.assign({}, verbosity, { enabled: false }) }),
						});
					}
					if (next !== entry) {
						perModel[model] = next;
						changed = true;
					}
				}
				return changed ? Object.assign({}, previous, { perModel }) : previous;
			});
		}, [catalog, draftPerModelKey]);
		const dirty = draft !== null && baseline !== null && JSON.stringify(draft) !== baseline;

		const requestClose = useCallback(() => {
			if (dirty) setConfirmClose(true);
			else panel.set(false);
		}, [dirty]);

		useEffect(() => {
			const onKeyDown = (event) => {
				if (event.key !== "Escape") return;
				event.preventDefault();
				requestClose();
			};
			document.addEventListener("keydown", onKeyDown);
			return () => document.removeEventListener("keydown", onKeyDown);
		}, [requestClose]);

		const save = useCallback(() => {
			if (draft === null) return;
			const problem = jsonProblem(draft.extraBodyText);
			if (problem !== "") {
				setNotice({ kind: "error", text: problem });
				return;
			}
			setBusy(true);
			setNotice({ kind: "idle", text: "" });
			postJson("/state", {
				region: draft.region,
				reasoning: draft.reasoning,
				filters: draft.filters,
				routing: draft.routing,
				perModel: draft.perModel,
				perModelReplace: true,
				sampling: draft.sampling,
				extraBodyText: draft.extraBodyText,
			})
				.then((payload) => {
					adopt(payload);
					setConfirmClose(false);
					setNotice({ kind: "ok", text: t("saved") });
				})
				.catch((failure) => setNotice({ kind: "error", text: t("saveFailed") + failure.message }))
				.finally(() => setBusy(false));
		}, [adopt, draft]);

		const exportConfig = useCallback(() => {
			if (draft === null) return;
			const payload = { app: "dsh-openrouter-controlled", version: 2, exportedAt: new Date().toISOString(), state: draft };
			try {
				const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
				const url = URL.createObjectURL(blob);
				const link = document.createElement("a");
				link.href = url;
				link.download = "openrouter-config.json";
				document.body.appendChild(link);
				link.click();
				document.body.removeChild(link);
				setTimeout(() => URL.revokeObjectURL(url), 1000);
			} catch (failure) {
				setNotice({ kind: "error", text: String(failure && failure.message ? failure.message : failure) });
			}
		}, [draft]);

		const importConfig = useCallback((file) => {
			if (file === null || file === undefined) return;
			setBusy(true);
			setNotice({ kind: "idle", text: "" });
			file.text()
				.then((text) => {
					const parsed = JSON.parse(text);
					return postJson("/state", { replace: true, state: parsed && parsed.state ? parsed.state : parsed });
				})
				.then((payload) => {
					adopt(payload);
					setProviderRows({});
					setConfirmClose(false);
					setNotice({ kind: "ok", text: t("imported") });
				})
				.catch((failure) => setNotice({ kind: "error", text: t("importFailed") + (failure && failure.message ? failure.message : String(failure)) }))
				.finally(() => setBusy(false));
		}, [adopt]);

		const reveal = useCallback(() => {
			postJson("/reveal", {})
				.then((payload) => setNotice({ kind: "ok", text: String(payload.directory || "") }))
				.catch((failure) => setNotice({ kind: "error", text: failure.message }));
		}, []);

		const primaryModel = draft !== null && Array.isArray(draft.routing.models) ? draft.routing.models[0] || "" : "";
		const primaryView = draft === null ? null : modelFilters(draft, primaryModel);
		const primarySampling = draft === null ? null : modelSampling(draft, primaryModel);
		const primaryReasoning = draft === null ? "off" : modelReasoning(draft, primaryModel);

		if (draft === null) {
			return h("div", { className: "dsh-or-overlay", onMouseDown: (event) => { if (event.target === event.currentTarget) requestClose(); } },
				h("div", { className: "dsh-or-card", ref: cardRef, role: "dialog", "aria-modal": "true", "aria-label": t("title"), tabIndex: -1 },
					h(StyleTag, null),
					h("div", { className: "dsh-or-head" },
						h("p", { className: "dsh-or-title" }, t("title")),
						h("span", { className: "dsh-or-grow" }),
						h("button", { className: "dsh-or-close", type: "button", onClick: () => panel.set(false), "aria-label": t("exit") }, "×")),
					h("div", { className: "dsh-or-body" },
						notice.kind === "error" ? h("p", { className: "dsh-or-bad" }, notice.text) : h("p", { className: "dsh-or-note" }, t("loading")),
						notice.kind === "error"
							? h("div", { className: "dsh-or-inline", style: { marginTop: "10px" } },
								h("button", { type: "button", className: "dsh-or-btn", onClick: () => { initialise(); loadModels(false); } }, t("retry")),
								h("button", { type: "button", className: "dsh-or-btn", onClick: () => panel.set(false) }, t("exit")))
							: null),
				));
		}

		const key = meta && meta.key ? meta.key : null;
		const status = meta && meta.status ? meta.status : null;
		const problem = jsonProblem(draft.extraBodyText);

		return h("div", {
			className: "dsh-or-overlay",
			onMouseDown: (event) => {
				if (event.target === event.currentTarget) requestClose();
			},
		},
			h("div", { className: "dsh-or-card", ref: cardRef, role: "dialog", "aria-modal": "true", "aria-label": t("title"), tabIndex: -1 },
				h(StyleTag, null),
				h("div", { className: "dsh-or-head" },
					h("div", null,
						h("p", { className: "dsh-or-title" }, t("title")),
						h("p", { className: "dsh-or-sub" }, status && status.provider ? t("subtitle") + " · " + String(status.provider) : t("subtitle")),
					),
					h("span", { className: "dsh-or-grow" }),
					h("button", { className: "dsh-or-close", type: "button", onClick: requestClose, "aria-label": t("exit") }, "×"),
				),
				h("div", { className: "dsh-or-body" },
					confirmClose
						? h("div", { className: "dsh-or-confirm" },
							h("span", null, t("unsavedWarn")),
							h("span", { className: "dsh-or-grow" }),
							h("button", { type: "button", className: "dsh-or-btn", onClick: () => setConfirmClose(false) }, t("keepEditing")),
							h("button", { type: "button", className: "dsh-or-btn dsh-or-btnPrimary", onClick: () => panel.set(false) }, t("discard")))
						: null,
					key && key.configured !== true ? h("p", { className: "dsh-or-warn" }, t("keyMissing")) : null,
					status && status.registered !== true
						? h("p", { className: "dsh-or-warn" }, t("notRegistered") + String(status.reason || ""))
						: null,
					h(JsonSection, { draft, setDraft }),
					h("p", { className: "dsh-or-hint", style: { margin: "0 0 2px" } },
						t("effective") + ": "
						+ (draft.routing.models.length > 0 ? draft.routing.models.join(" → ") : "no model")
						+ " · reasoning " + (primaryReasoning || "off")
						+ " · verbosity " + (primarySampling && primarySampling.verbosity && primarySampling.verbosity.enabled ? primarySampling.verbosity.value : "off")
						+ " · region " + (primaryView ? primaryView.region : "none")
						+ " · filters " + (primaryView && !filtersAreOpen(primaryView, primaryView.region) ? "on" : "off")
						+ (lastServed && lastServed.model
							? " · " + t("lastServed") + " " + lastServed.model + (lastServed.provider ? " (" + lastServed.provider + ")" : "")
							: "")),
					h(ModelSelectSection, {
						draft,
						setDraft,
						catalog,
						source,
						error: catalogError,
						onRefresh: refreshAll,
						refreshing,
						providerRows,
						onLoadProviders: loadProviders,
						drag,
						setDrag,
					}),
					h("div", { className: "dsh-or-sec", style: { marginTop: "12px" } },
						h("div", { className: "dsh-or-secHead" },
							h("span", { className: "dsh-or-dots" }),
							h("span", null, t("previewTitle")),
							h("span", { className: "dsh-or-grow" }),
							h("button", {
								type: "button",
								className: "dsh-or-btn",
								onClick: () => postJson("/preview", { state: draft })
									.then((payload) => setPreview({ text: JSON.stringify(payload.body, null, 2), error: "" }))
									.catch((failure) => setPreview({ text: "", error: failure.message })),
							}, t("previewRefresh")),
						),
						h("div", { className: "dsh-or-secBody" },
							h("p", { className: "dsh-or-hint", style: { margin: "0 0 6px" } }, t("previewHint")),
							preview.error !== ""
								? h("p", { className: "dsh-or-bad" }, preview.error)
								: h("textarea", {
									className: "dsh-or-textarea",
									style: { minHeight: "200px", resize: "vertical" },
									readOnly: true,
									spellCheck: false,
									value: preview.text,
									"aria-label": t("previewTitle"),
								}))),
				),
				h("div", { className: "dsh-or-foot" },
					h("button", { className: "dsh-or-btn dsh-or-btnPrimary", type: "button", disabled: busy || problem !== "", title: problem, onClick: save }, busy ? t("saving") : t("save")),
					h("button", { className: "dsh-or-btn", type: "button", onClick: exportConfig }, t("export")),
					h("button", { className: "dsh-or-btn", type: "button", onClick: () => { if (fileRef.current) fileRef.current.click(); } }, t("import")),
					h("input", {
						ref: fileRef,
						type: "file",
						accept: "application/json,.json",
						style: { display: "none" },
						onChange: (event) => {
							const file = event.target.files && event.target.files[0];
							event.target.value = "";
							importConfig(file);
						},
					}),
					h("button", { className: "dsh-or-btn", type: "button", onClick: reveal }, t("openDir")),
					h("span", { className: "dsh-or-grow" }),
					problem !== ""
						? h("span", { className: "dsh-or-hint", style: { color: "var(--dsw-alias-state-error-primary)" } }, problem)
						: notice.kind === "ok"
							? h("span", { className: "dsh-or-hint" }, notice.text)
							: notice.kind === "error"
								? h("span", { className: "dsh-or-hint", style: { color: "var(--dsw-alias-state-error-primary)" } }, notice.text)
								: null,
					h("button", { className: "dsh-or-btn", type: "button", onClick: () => panel.set(false) }, t("exit")),
				),
			),
		);
	}

	// ------------------------------------------------------------- the seats --

	/** The overlay seat: mounted for the life of the page, opens on demand. */
	function OverlayHost() {
		const open = usePanelOpen();
		if (!open) return null;
		return h(Boundary, { label: t("title"), onClose: () => panel.set(false) }, h(OpenRouterPanel, null));
	}

	/** The composer model-menu row. */
	/**
	 * The composer-menu row.
	 *
	 * Inline styles carry the layout the host's own menu cells use, so the row
	 * reads correctly even where a stylesheet injected from the panel cannot
	 * reach it (the menu renders through a host portal); the class names still
	 * add the hover surface once the stylesheet is present.
	 */
	const MENU_ROW_STYLE = {
		boxSizing: "border-box",
		display: "flex",
		alignItems: "center",
		gap: "6px",
		minWidth: "100%",
		height: "34px",
		padding: "0 8px",
		border: "none",
		borderRadius: "var(--dsw-radius-md, 8px)",
		background: "transparent",
		color: "var(--dsw-alias-label-primary)",
		fontSize: "13px",
		lineHeight: "20px",
		fontWeight: 400,
		textAlign: "left",
		cursor: "pointer",
	};
	const MENU_LABEL_STYLE = { flex: "0 0 auto", whiteSpace: "nowrap" };
	const MENU_VALUE_STYLE = {
		flex: "1 1 auto",
		minWidth: 0,
		overflow: "hidden",
		textOverflow: "ellipsis",
		whiteSpace: "nowrap",
		textAlign: "right",
		color: "var(--dsw-alias-label-tertiary)",
	};
	const MENU_CHEVRON_STYLE = { flex: "0 0 auto", display: "inline-flex", color: "var(--dsw-alias-label-tertiary)" };

	function ModelMenuRow(props) {
		const locked = props && props.locked === true;
		return h(React.Fragment, null,
			h(StyleTag, null),
			h(Boundary, { label: t("menuLabel") }, h("button", {
				type: "button",
				role: "menuitem",
				className: "dsh-or-row",
				style: Object.assign({}, MENU_ROW_STYLE, locked ? { opacity: 0.5, cursor: "default" } : null),
				disabled: locked,
				onClick: () => {
					if (typeof props.dismiss === "function") props.dismiss();
					panel.set(true);
				},
			},
				h("span", { className: "dsh-or-rowLabel", style: MENU_LABEL_STYLE }, t("menuLabel")),
				h("span", { className: "dsh-or-rowValue", style: MENU_VALUE_STYLE }, t("menuValue")),
				h("span", { className: "dsh-or-rowChevron", style: MENU_CHEVRON_STYLE }, h(Icon, { name: "chevronRight", size: 12 })),
			)));
	}

	// ----------------------------------------------------------------- apply --

	const name = "openrouter";
	const inject = ["slots"];

	function apply(ctx) {
		try {
			const locale = typeof ctx.get === "function" ? ctx.get("locale") : undefined;
			if (locale && typeof locale.register === "function" && typeof locale.bind === "function") {
				ctx.effect(() => locale.register(NS, { en, zh }), "dsh-openrouter: dictionaries");
				serviceTranslate = locale.bind(NS);
			}
		} catch (_error) {
			serviceTranslate = null;
		}

		try {
			if (typeof document !== "undefined" && document.head) {
				const sheet = document.createElement("style");
				sheet.setAttribute("data-dsh-openrouter", "stylesheet");
				sheet.textContent = CSS;
				document.head.appendChild(sheet);
				ctx.effect(() => () => {
					if (sheet.parentNode) sheet.parentNode.removeChild(sheet);
				}, "dsh-openrouter: stylesheet");
			}
		} catch (_error) {
			// The per-component <style> elements remain the fallback.
		}

		ctx.effect(() => ctx.slots.inject("shell.overlay", () => ctx.slots.register({
			name: "shell.overlay",
			id: "openrouter-panel",
			order: 60,
			locale: NS,
		}, OverlayHost)), "dsh-openrouter: panel overlay");

		ctx.effect(() => ctx.slots.inject("conversation.input.model.options", () => ctx.slots.register({
			name: "conversation.input.model.options",
			id: "openrouter",
			order: 20,
			label: () => t("menuLabel"),
			locale: NS,
		}, ModelMenuRow)), "dsh-openrouter: model menu row");

		ctx.effect(() => ctx.slots.inject("settings.section", () => ctx.slots.register({
			name: "settings.section",
			id: "openrouter",
			order: 45,
			label: () => t("menuLabel"),
			locale: NS,
		}, () => h(Boundary, { label: t("menuLabel") }, h(SettingsSection, null)))), "dsh-openrouter: settings page");
	}

	exports.name = name;
	exports.inject = inject;
	exports.apply = apply;
	return module.exports;
}
});
