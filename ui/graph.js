// Agent network graph (SVG). Nodes highlight as agents activate;
// peer networks render inside a dashed boundary labeled with their origin.

const NODE_W = 168;
const NODE_H = 40;

export class Graph {
  constructor(container) {
    this.container = container;
    this.nodes = new Map(); // name -> {x, y, peer}
    this.edges = [];
    this.boundaries = [];
  }

  /** Lay out a network: front agent on top, internal agents below, peers to the right. */
  setNetwork(network, { peer = false, origin = null } = {}) {
    const agents = [...network.agents.values()];
    const front = network.frontAgent;
    const internal = agents.filter((a) => a.name !== front.name);
    const xBase = peer ? 460 : 40;
    const yBase = peer ? 150 : 30;

    this.nodes.set(front.name, { x: xBase + 110, y: yBase, peer });
    internal.forEach((agent, i) => {
      this.nodes.set(agent.name, { x: xBase + i * (NODE_W + 18), y: yBase + 110, peer });
    });
    if (peer) {
      const width = Math.max(internal.length, 1) * (NODE_W + 18) + 30;
      this.boundaries.push({
        x: xBase - 16, y: yBase - 34, width, height: 230,
        label: `peer site: ${origin ?? ''} (runs locally)`,
      });
    }
    for (const agent of agents) {
      for (const ref of agent.tools ?? []) {
        const target = ref.startsWith('action:') ? null : ref;
        if (target && this.nodes.has(target)) {
          this.edges.push({ from: agent.name, to: target });
        } else if (target && !peer) {
          // Symbolic peer reference: placeholder node until the peer loads.
          if (!this.nodes.has(target)) {
            this.nodes.set(target, { x: 640, y: 150, peer: true, placeholder: true });
          }
          this.edges.push({ from: agent.name, to: target, peerLink: true });
        }
      }
    }
    this.render();
  }

  /** Lay out a loaded peer network from its agent names (first = front). */
  setPeerAgents(names, origin) {
    const [front, ...internal] = names;
    const xBase = 460;
    const yBase = 150;
    if (front) this.nodes.set(front, { x: xBase + 110, y: yBase, peer: true });
    internal.forEach((name, i) => {
      this.nodes.set(name, { x: xBase + i * (NODE_W + 18), y: yBase + 110, peer: true });
      if (front) this.edges.push({ from: front, to: name });
    });
    const width = Math.max(internal.length, 1) * (NODE_W + 18) + 30;
    this.boundaries = [{
      x: xBase - 16, y: yBase - 34, width, height: 230,
      label: `peer site: ${origin ?? ''} (runs locally)`,
    }];
    this.render();
  }

  setActive(agentName) {
    this.active = agentName;
    this.render();
  }

  render() {
    const width = 980;
    const height = 430;
    const center = (n) => ({ x: n.x + NODE_W / 2, y: n.y + NODE_H / 2 });
    const edgeSvg = this.edges
      .filter((e) => this.nodes.has(e.from) && this.nodes.has(e.to))
      .map((e) => {
        const a = center(this.nodes.get(e.from));
        const b = center(this.nodes.get(e.to));
        return `<line class="edge" x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}"
          ${e.peerLink ? 'stroke-dasharray="5 4"' : ''}/>`;
      })
      .join('');
    const boundarySvg = this.boundaries
      .map(
        (b) => `<rect class="boundary" x="${b.x}" y="${b.y}" width="${b.width}" height="${b.height}"/>
                <text class="boundary-label" x="${b.x + 10}" y="${b.y + 20}">${escapeHtml(b.label)}</text>`,
      )
      .join('');
    const nodeSvg = [...this.nodes.entries()]
      .map(([name, n]) => `
        <g class="node ${n.peer ? 'peer' : ''} ${this.active === name ? 'active' : ''}">
          <rect x="${n.x}" y="${n.y}" width="${NODE_W}" height="${NODE_H}" rx="8"></rect>
          <text x="${n.x + NODE_W / 2}" y="${n.y + NODE_H / 2 + 4}" text-anchor="middle">${escapeHtml(name)}</text>
        </g>`)
      .join('');
    this.container.innerHTML =
      `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="Agent network graph">` +
      `${boundarySvg}${edgeSvg}${nodeSvg}</svg>`;
  }
}

function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}
