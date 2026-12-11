export function hasMeaningfulHandleContent (nodes: Iterable<Node>): boolean {
  return Array.from(nodes).some(node => node.nodeType === Node.ELEMENT_NODE
    ? (node as Element).hasAttribute("data-vuetable-handle-icon") ? hasMeaningfulHandleContent(node.childNodes) : true
    : node.nodeType === Node.TEXT_NODE && !!node.textContent?.trim());
}

export function decorateHandleContent (button: HTMLElement, nodes: Node[]) {
  let fallback: Text | undefined;
  const reconcile = () => {
    if (hasMeaningfulHandleContent(nodes)) fallback?.remove();
    else {
      fallback ||= button.ownerDocument.createTextNode("⠿");
      if (fallback.parentNode !== button) button.appendChild(fallback);
    }
  };
  reconcile();
  const hosts = nodes.filter(node => node.nodeType === Node.ELEMENT_NODE && (node as Element).hasAttribute("data-vuetable-handle-component"));
  const Observer = button.ownerDocument.defaultView?.MutationObserver;
  const observer = Observer && hosts.length ? new Observer(reconcile) : undefined;
  hosts.forEach(host => observer?.observe(host, { childList: true, subtree: true, characterData: true }));
  return () => { observer?.disconnect(); fallback?.remove(); };
}
