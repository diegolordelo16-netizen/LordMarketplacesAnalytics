/* Lord Profit: pure local simulation. Currencies are integer cents; rates are basis points. */
(() => {
  'use strict';
  const names = Object.freeze({ shopee: 'Shopee', mercado: 'Mercado Livre', tiktok: 'TikTok Shop', shein: 'Shein', temu: 'Temu' });
  const MAX_PRICE = 100_000_000;
  // Historical assumptions from the supplied v15 model, not live marketplace rates.
  const rules = {
    shopee: [[1, 899, 2000, 0, 5000, 0], [900, 7999, 2000, 450, 0, 0], [8000, 9999, 1400, 1600, 0, 500], [10000, 19999, 1400, 2000, 0, 500], [20000, 49999, 1400, 2600, 0, 500], [50000, MAX_PRICE, 1400, 2600, 0, 800]],
    mercado: [[1, 1249, 1900, 0, 5000, 0], [1250, 1899, 1900, 625, 0, 0], [1900, 4899, 1900, 665, 0, 0], [4900, 7899, 1900, 775, 0, 0], [7900, MAX_PRICE, 1900, 0, 0, 0]],
    tiktok: [[1, 4999, 1000, 400, 0, 0], [5000, MAX_PRICE, 600, 600, 0, 0]],
    shein: [[1, MAX_PRICE, 1800, 0, 0, 0]],
    temu: [[1, MAX_PRICE, 0, 0, 0, 0]],
  };
  const channels = Object.keys(names);
  const validate = (v, max, label, min = 0) => {
    if (!Number.isSafeInteger(v) || v < min || v > max) throw new Error('Valor inválido: ' + label + '.');
    return v;
  };
  function bands(x, platform = x.platform) {
    if (!Object.hasOwn(names, platform)) throw new Error('Selecione um canal válido.');
    if (x.mode === 'manual') return [[1, MAX_PRICE, x.commission, x.fixedFee, 0, x.pix]];
    return rules[platform].map(([lo, hi, fee, fixed, fixedPct, pix]) => [
      lo, hi, platform === 'mercado' && x.platform === 'mercado' ? x.commission : fee,
      fixed + (platform === 'shopee' && x.shopeeCpf ? 300 : 0), fixedPct, pix,
    ]);
  }
  function atPrice(x, price, band, affiliate) {
    const [, , fee, fixed, fixedPct, pix] = band;
    const revenue = price + x.shippingReceived;
    const tax = revenue * x.tax / 10000;
    const platformFees = price * (fee + fixedPct + x.extraFee) / 10000 + fixed;
    const affiliateFee = affiliate ? price * x.affiliate / 10000 : 0;
    const logistics = x.packaging + x.shippingCost;
    const contribution = revenue - x.cost - logistics - tax - platformFees - affiliateFee;
    return { revenue, tax, platformFees, affiliateFee, contribution,
      margin: 100 * contribution / revenue, buyerPix: price * (1 - pix / 10000) + x.shippingReceived };
  }
  // Test each fee band independently: crossing into the next band can reduce contribution.
  function minimumPrice(x, schedule, affiliate, targetMargin) {
    for (const band of schedule) {
      const [lo, hi, fee, , fixedPct] = band;
      const meets = p => {
        const r = atPrice(x, p, band, affiliate);
        return r.contribution + 1e-7 >= r.revenue * targetMargin / 10000;
      };
      if (meets(lo)) return lo;
      if (10000 - x.tax - x.extraFee - fee - fixedPct - (affiliate ? x.affiliate : 0) <= targetMargin || !meets(hi)) continue;
      let left = lo + 1, right = hi;
      while (left < right) {
        const mid = Math.floor((left + right) / 2);
        if (meets(mid)) right = mid; else left = mid + 1;
      }
      return left;
    }
    return null;
  }
  // Both successive discounts round to cents. Invert the actual price function,
  // not an approximate combined percentage; a required final cent may be unreachable.
  function discountedPrice(listPrice, offer, coupon) {
    return Math.round(Math.round(listPrice * (10000 - offer) / 10000) * (10000 - coupon) / 10000);
  }
  function minimumListPrice(finalPrice, offer, coupon) {
    if (finalPrice === null || discountedPrice(MAX_PRICE, offer, coupon) < finalPrice) return null;
    let lo = 1, hi = MAX_PRICE;
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2);
      if (discountedPrice(mid, offer, coupon) >= finalPrice) hi = mid;
      else lo = mid + 1;
    }
    return lo;
  }
  function simulate(x) {
    if (!['manual', 'v15'].includes(x.mode)) throw new Error('Selecione a origem das taxas.');
    for (const k of ['cost', 'packaging', 'shippingCost', 'shippingReceived', 'fixedFee', 'adBudget', 'monthlyFixed']) validate(x[k], MAX_PRICE, k);
    for (const k of ['commission', 'extraFee', 'tax', 'affiliate', 'pix', 'targetMargin']) validate(x[k], 10000, k);
    for (const k of ['offer', 'coupon']) validate(x[k], 9999, k);
    validate(x.roas, 1000000, 'ROAS');
    validate(x.units, 1000000, 'unidades');
    validate(x.listPrice, MAX_PRICE, 'preço da vitrine', 1);
    const price = discountedPrice(x.listPrice, x.offer, x.coupon);
    if (price < 1) throw new Error('O preço após descontos deve ser positivo.');
    const schedule = bands(x);
    const current = schedule.find(([lo, hi]) => price >= lo && price <= hi);
    const direct = atPrice(x, price, current, false);
    const affiliate = atPrice(x, price, current, true);
    const adsResult = x.adBudget * x.roas / 100;
    const adUnits = adsResult / price;
    const floor = minimumPrice(x, schedule, false, 0);
    const affiliateFloor = minimumPrice(x, schedule, true, 0);
    const target = minimumPrice(x, schedule, false, x.targetMargin);
    const targetAffiliate = minimumPrice(x, schedule, true, x.targetMargin);
    const listMinimum = final => minimumListPrice(final, x.offer, x.coupon);
    return {
      price, direct, affiliate, floor, affiliateFloor, target, targetAffiliate,
      listFloor: listMinimum(floor),
      listAffiliateFloor: listMinimum(affiliateFloor),
      listTarget: listMinimum(target),
      listTargetAffiliate: listMinimum(targetAffiliate),
      monthlyUnits: direct.contribution > 0 ? Math.ceil(x.monthlyFixed / direct.contribution) : null,
      monthlyResult: x.units * direct.contribution - x.monthlyFixed,
      roasMin: direct.contribution > 0 ? price / direct.contribution : null,
      acosMax: direct.contribution > 0 ? 100 * direct.contribution / price : null,
      adsResult, adUnits, cpa: adUnits > 0 ? x.adBudget / adUnits : null,
      adProfit: adUnits * direct.contribution - x.adBudget,
      comparisons: x.mode === 'v15' ? channels.map(platform => {
        const band = bands(x, platform).find(([lo, hi]) => price >= lo && price <= hi);
        return { platform, direct: atPrice(x, price, band, false).contribution, affiliate: atPrice(x, price, band, true).contribution };
      }).sort((a, b) => b.direct - a.direct) : [],
    };
  }
  const fields = [
    ['listPrice', 'Preço da vitrine (R$)', '199,90'], ['cost', 'Custo do produto (R$)', '89,00'],
    ['offer', 'Desconto da oferta (%)', '0'], ['coupon', 'Cupom pago pelo vendedor (%)', '0'],
    ['shippingCost', 'Frete pago pela loja (R$)', '0'], ['shippingReceived', 'Frete recebido pela loja (R$)', '0'],
    ['packaging', 'Embalagem (R$)', '0'], ['tax', 'Imposto sobre receita (%)', '0'],
    ['commission', 'Comissão (%)', ''], ['fixedFee', 'Tarifa fixa por unidade (R$)', ''],
    ['extraFee', 'Outras taxas variáveis (%)', '0'], ['affiliate', 'Comissão do afiliado (%)', '0'],
    ['pix', 'Desconto Pix bancado pela plataforma (%)', '0'], ['targetMargin', 'Margem alvo (%)', '15'],
    ['units', 'Unidades no cenário mensal', '0'], ['monthlyFixed', 'Custos fixos mensais (R$)', '0'],
    ['adBudget', 'Investimento em Ads (R$)', '0'], ['roas', 'ROAS hipotético (×)', '0'],
  ];
  const number = (raw, scale) => {
    if (!/^\d{1,8}(?:[.,]\d{1,2})?$/.test(raw.trim())) throw new Error('Informe um número com até duas casas decimais.');
    return Math.round(Number(raw.trim().replace(',', '.')) * scale);
  };
  const money = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
  const decimal = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 2 });
  const brl = cents => cents === null ? 'Não atingível' : money.format(cents / 100);
  const qty = value => value === null ? 'Não aplicável' : decimal.format(value);
  const pct = value => value === null ? 'Não aplicável' : qty(value) + '%';
  const multiple = value => value === null ? 'Não aplicável' : qty(value) + '×';
  function metrics(r) {
    return [
      ['Preço após oferta e cupom', brl(r.price)], ['Total para o cliente no Pix, com frete', brl(r.direct.buyerPix)],
      ['Receita unitária, com frete recebido', brl(r.direct.revenue)], ['Tarifas da plataforma e extras', brl(r.direct.platformFees)],
      ['Imposto estimado', brl(r.direct.tax)], ['Comissão do afiliado', brl(r.affiliate.affiliateFee)],
      ['Contribuição por venda direta', brl(r.direct.contribution)], ['Margem direta sobre a receita', pct(r.direct.margin)],
      ['Contribuição por venda com afiliado', brl(r.affiliate.contribution)], ['Margem com afiliado', pct(r.affiliate.margin)],
      ['Preço de equilíbrio final (direto)', brl(r.floor)], ['Preço de equilíbrio final (afiliado)', brl(r.affiliateFloor)],
      ['Preço final para margem alvo (direto)', brl(r.target)], ['Preço final para margem alvo (afiliado)', brl(r.targetAffiliate)],
      ['Vitrine mínima com os descontos informados (direto)', brl(r.listFloor)],
      ['Vitrine mínima com os descontos informados (afiliado)', brl(r.listAffiliateFloor)],
      ['Vitrine para margem alvo com os descontos (direto)', brl(r.listTarget)],
      ['Vitrine para margem alvo com os descontos (afiliado)', brl(r.listTargetAffiliate)],
      ['Unidades para cobrir fixos mensais', qty(r.monthlyUnits)], ['Resultado mensal antes de Ads', brl(r.monthlyResult)],
      ['ROAS mínimo para empatar', multiple(r.roasMin)], ['ACoS máximo para empatar', pct(r.acosMax)],
      ['Receita em Ads simulada', brl(r.adsResult)], ['Unidades estimadas via Ads', qty(r.adUnits)],
      ['CPA estimado', r.cpa === null ? 'Não aplicável' : brl(r.cpa)], ['Contribuição após Ads', brl(r.adProfit)],
    ];
  }
  function markup() {
    return `<form id="lord-profit-form">
      <p>Compare cenários de preço, cupom, afiliado e Ads sem alterar nenhum anúncio. Os exemplos de custo e venda são fictícios; confirme os dados da sua loja.</p>
      <p class="muted small">A tabela v15 é uma referência histórica do modelo enviado (2026), sem confirmação de vigência. Selecione taxas manuais para reproduzir a cobrança da sua conta. Informe o frete real; nunca aplicamos automaticamente a tarifa de um pacote leve a um capacete.</p>
      <div class="form-grid">
        <label>Canal<select name="platform">${channels.map(k => `<option value="${k}">${names[k]}</option>`).join('')}</select></label>
        <label>Origem das taxas<select name="mode"><option value="manual">Taxas da minha loja (manual)</option><option value="v15">Tabela histórica Lord Profit v15</option></select></label>
        <label>SKU (opcional)<input name="sku" maxlength="80" autocomplete="off"></label>
        <label><input name="shopeeCpf" type="checkbox" disabled> Acréscimo Shopee CPF 450+ no perfil v15</label>
        ${fields.map(([k, label, value]) => `<label>${label}<input name="${k}" inputmode="decimal" maxlength="12" value="${value}"></label>`).join('')}
      </div>
      <p class="muted small">O cupom é aplicado depois do desconto da oferta. No modo v15, as faixas vêm do modelo; informe a comissão ao simular no Mercado Livre. Para comparar a partir de outro canal, a referência do Mercado Livre é 19%. Um desconto Pix bancado pela plataforma não diminui a receita do lojista neste cenário. O preço de equilíbrio pode mudar ao cruzar uma faixa de tarifa; simule o valor final exato. Os mínimos de vitrine incluem a oferta e o cupom informados, com arredondamento sequencial. Um preço maior não garante a mesma margem em outra faixa. Não use estes resultados como lucro ou tarifa já conciliados.</p>
      <div class="actions"><button type="submit" class="btn primary">Simular Lord Profit</button><button class="btn" type="button" data-profit-save disabled>Salvar cenário neste navegador</button><button class="btn" type="button" data-profit-restore>Carregar último cenário</button><button class="btn" type="button" data-profit-export disabled>Exportar CSV</button></div>
      <p data-profit-status role="status" class="muted"></p><div data-profit-results class="out" aria-live="polite"></div>
    </form>`;
  }
  function read(form) {
    const raw = Object.fromEntries(new FormData(form));
    const { platform, mode } = raw;
    const value = { platform, mode, shopeeCpf: raw.shopeeCpf === 'on' };
    for (const [key, label] of fields) {
      if (mode === 'v15' && ((key === 'commission' && platform !== 'mercado') || key === 'fixedFee' || key === 'pix')) { value[key] = 0; continue; }
      try { value[key] = number(raw[key], key === 'units' ? 1 : 100); }
      catch { throw new Error(label + ': informe um número válido; use 0 se não houver cobrança.'); }
      if (key === 'units' && !/^\d+$/.test(raw[key].trim())) throw new Error('Informe unidades inteiras.');
    }
    return value;
  }
  function appendTable(doc, root, headers, rows, colorIndex = []) {
    const table = doc.createElement('table');
    const head = table.createTHead().insertRow();
    for (const label of headers) {
      const cell = doc.createElement('th');
      cell.scope = 'col'; cell.textContent = label; head.append(cell);
    }
    const body = table.createTBody();
    for (const row of rows) {
      const tr = body.insertRow();
      row.forEach((value, i) => {
        const cell = tr.insertCell();
        cell.textContent = value;
        if (colorIndex.includes(i) && value.includes('-')) cell.classList.add('bad-text');
      });
    }
    root.append(table);
  }
  function comparisonRows(r) {
    return r.comparisons.map(c => [names[c.platform], brl(c.direct), brl(c.affiliate)]);
  }
  function comparisonChart(doc, values) {
    const chart = doc.createElement('ul');
    chart.className = 'lord-profit-comparison';
    chart.setAttribute('aria-label', 'Contribuição direta por canal, em reais');
    const scale = Math.max(1, ...values.map(value => Math.abs(value.direct)));
    for (const value of values) {
      const item = doc.createElement('li');
      const label = doc.createElement('span');
      const bar = doc.createElement('progress');
      const amount = doc.createElement('strong');
      label.textContent = names[value.platform];
      amount.textContent = brl(value.direct);
      bar.max = scale;
      bar.value = Math.abs(value.direct);
      bar.setAttribute('aria-hidden', 'true');
      bar.className = value.direct < 0 ? 'is-loss' : 'is-gain';
      if (value.direct < 0) amount.className = 'bad-text';
      item.append(label, bar, amount);
      chart.append(item);
    }
    return chart;
  }
  function render(form, r) {
    const doc = form.ownerDocument;
    const out = form.querySelector('[data-profit-results]');
    out.replaceChildren();
    appendTable(doc, out, ['Indicador', 'Simulação'], metrics(r));
    if (r.comparisons.length) {
      const heading = doc.createElement('h3');
      heading.textContent = 'Comparação histórica com o mesmo frete e custo informado';
      out.append(heading, comparisonChart(doc, r.comparisons));
      appendTable(doc, out, ['Canal', 'Contribuição direta', 'Com afiliado'], comparisonRows(r), [1, 2]);
    }
  }
  function csvCell(value) {
    let s = String(value);
    if (/^[\s\u0000-\u001f]*[=+@-]/.test(s) || /^[\t\r\n]/.test(s)) s = "'" + s;
    return '"' + s.replaceAll('"', '""') + '"';
  }
  function exportCsv(form, r) {
    const input = read(form);
    const rows = [['Canal', names[input.platform]], ['Origem', input.mode === 'manual' ? 'Manual' : 'Histórica v15'], ['SKU', form.elements.sku.value], ...metrics(r)];
    if (r.comparisons.length) rows.push([], ['Canal', 'Contribuição direta', 'Com afiliado'], ...comparisonRows(r));
    const csv = '\uFEFF' + rows.map(row => row.map(csvCell).join(';')).join('\r\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const link = form.ownerDocument.createElement('a');
    link.href = url; link.download = 'lord-profit-cenario.csv'; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  function bind(doc, getAccount = () => '') {
    const formFrom = e => e.target?.closest?.('#lord-profit-form');
    const status = (form, message) => { form.querySelector('[data-profit-status]').textContent = message; };
    const invalidate = form => {
      form.querySelector('[data-profit-results]').replaceChildren();
      for (const k of ['save', 'export']) form.querySelector('[data-profit-' + k + ']').disabled = true;
      status(form, '');
      const v15 = form.elements.mode.value === 'v15';
      const channel = form.elements.platform.value;
      form.elements.commission.disabled = v15 && channel !== 'mercado';
      for (const k of ['fixedFee', 'pix']) form.elements[k].disabled = v15;
      form.elements.shopeeCpf.disabled = !v15 || channel !== 'shopee';
    };
    doc.addEventListener('input', e => { const form = formFrom(e); if (form) invalidate(form); });
    doc.addEventListener('submit', e => {
      const form = formFrom(e);
      if (!form) return;
      e.preventDefault();
      invalidate(form);
      try {
        render(form, simulate(read(form)));
        for (const k of ['save', 'export']) form.querySelector('[data-profit-' + k + ']').disabled = false;
        status(form, 'Cenário calculado. Nenhum anúncio foi alterado.');
      } catch (err) { status(form, err.message); }
    });
    doc.addEventListener('click', e => {
      const form = formFrom(e);
      if (!form) return;
      const action = e.target.closest('[data-profit-save],[data-profit-restore],[data-profit-export]');
      if (!action) return;
      try {
        const key = 'lord-profit:v1:' + encodeURIComponent(String(getAccount() || 'sem-loja'));
        if (action.hasAttribute('data-profit-export')) exportCsv(form, simulate(read(form)));
        if (action.hasAttribute('data-profit-save')) {
          simulate(read(form));
          const keys = ['sku', 'platform', 'mode', ...fields.map(([k]) => k)];
          const snapshot = Object.fromEntries(keys.map(k => [k, form.elements[k].value]));
          snapshot.shopeeCpf = form.elements.shopeeCpf.checked;
          doc.defaultView.localStorage.setItem(key, JSON.stringify(snapshot));
          status(form, 'Cenário salvo neste navegador para a loja selecionada.');
        }
        if (action.hasAttribute('data-profit-restore')) {
          const snapshot = JSON.parse(doc.defaultView.localStorage.getItem(key) || 'null');
          if (!snapshot) { status(form, 'Nenhum cenário foi salvo para esta loja.'); return; }
          for (const k of ['sku', 'platform', 'mode', ...fields.map(([k]) => k)]) {
            if (typeof snapshot[k] === 'string') form.elements[k].value = snapshot[k];
          }
          form.elements.shopeeCpf.checked = snapshot.shopeeCpf === true;
          invalidate(form);
          form.requestSubmit();
        }
      } catch (err) { status(form, err.message); }
    });
  }
  globalThis.LordProfit = Object.freeze({ simulate, markup, bind, csvCell });
})();
