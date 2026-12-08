(() => {
  function render(content, back) {
    Portal.$('#page-title').textContent = 'Quotation Comparison';
    Portal.$('#page-subtitle').textContent = 'Find an RFQ with supplier quotation data';
    Portal.$('#view-label').textContent = 'COMPANY VIEW';
    content.innerHTML = `
      <div class="rfq-toolbar">
        <button type="button" class="button-secondary" data-comparison-back>Return to RFQs &amp; Quotes</button>
      </div>
      <section class="card rfq-card">
        <form class="rfq-comparison-form" autocomplete="off">
          <div class="rfq-comparison-field">
            <label for="comparison-rfq" class="form-label">RFQ Number</label>
            <input id="comparison-rfq" name="rfqNumber" class="form-control" type="text" inputmode="numeric"
              role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="comparison-rfq-options">
            <ul id="comparison-rfq-options" class="rfq-comparison-options" role="listbox" aria-label="Matching RFQ numbers" hidden></ul>
            <p class="rfq-message mb-0" role="status"></p>
          </div>
          <button type="submit" class="button-primary">Go</button>
        </form>
      </section>`;
    content.querySelector('[data-comparison-back]').addEventListener('click', back);
    const form = content.querySelector('form');
    const input = form.elements.rfqNumber;
    const list = content.querySelector('[role=listbox]');
    const status = form.querySelector('[role=status]');
    let selected = -1;
    let timer;
    let request;

    function close() {
      clearTimeout(timer);
      request?.abort();
      selected = -1;
      list.hidden = true;
      list.replaceChildren();
      input.setAttribute('aria-expanded', 'false');
      input.removeAttribute('aria-activedescendant');
    }

    function pick(option) {
      input.value = option.textContent;
      status.textContent = '';
      close();
    }

    async function suggest(prefix) {
      if (!input.isConnected) return;
      const controller = new AbortController();
      request = controller;
      status.textContent = 'Searching RFQ numbers…';
      try {
        const query = new URLSearchParams({ prefix });
        const response = await fetch(`/api/company/rfq/quotation-comparison/suggestions?${query}`, { signal: controller.signal });
        const data = await response.json();
        if (controller.signal.aborted || !input.isConnected) return;
        if (!response.ok) throw new Error(data.error || 'Could not load RFQ suggestions.');
        data.results.forEach((number, index) => {
          const option = document.createElement('li');
          option.id = `comparison-rfq-option-${index}`;
          option.setAttribute('role', 'option');
          option.setAttribute('aria-selected', 'false');
          option.textContent = number;
          option.addEventListener('pointerdown', event => event.preventDefault());
          option.addEventListener('click', () => pick(option));
          list.append(option);
        });
        list.hidden = !list.children.length;
        input.setAttribute('aria-expanded', String(!list.hidden));
        status.textContent = list.hidden ? 'No matching RFQ numbers found.' : '';
      } catch (error) {
        if (!controller.signal.aborted && input.isConnected) status.textContent = error.message;
      }
    }

    function scheduleSuggestions() {
      close();
      status.textContent = '';
      const prefix = input.value.trim();
      if (!prefix) return;
      if (!/^\d{1,10}$/.test(prefix)) {
        status.textContent = 'Enter an RFQ number of up to 10 digits.';
        return;
      }
      timer = setTimeout(() => suggest(prefix), 250);
    }
    input.addEventListener('input', scheduleSuggestions);
    input.addEventListener('focus', scheduleSuggestions);
    form.addEventListener('focusout', event => {
      if (event.target === input) {
        close();
        status.textContent = '';
      }
    });
    input.addEventListener('keydown', event => {
      if (event.key === 'Escape') {
        close();
        status.textContent = '';
      } else if (!list.hidden && ['ArrowDown', 'ArrowUp'].includes(event.key)) {
        event.preventDefault();
        list.children[selected]?.setAttribute('aria-selected', 'false');
        const last = list.children.length - 1;
        selected = event.key === 'ArrowDown' ? (selected >= last ? 0 : selected + 1) : (selected <= 0 ? last : selected - 1);
        const option = list.children[selected];
        option.setAttribute('aria-selected', 'true');
        input.setAttribute('aria-activedescendant', option.id);
        option.scrollIntoView({ block: 'nearest' });
      } else if (event.key === 'Enter' && selected >= 0) {
        event.preventDefault();
        pick(list.children[selected]);
      }
    });
    form.addEventListener('submit', event => {
      event.preventDefault();
      close();
      status.textContent = '';
    });
  }
  window.QuotationComparison = { render };
})();
