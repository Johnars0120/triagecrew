// Agent network graph (SVG). Nodes highlight as agents activate (including
// multiple agents running in parallel); peer networks render in a completely
// separate zone inside a dashed boundary labeled with their origin. Clicking
// any node opens an inspector panel showing its declarative JSON definition.

import { escapeHtml } from './markdown.js';

export const NODE_W = 180;
export const NODE_H = 50;
const GAP_X = 20;
const ROW_GAP = 56;
const PAD_X = 32;
const PAD_TOP = 20;
const PAD_BOTTOM = 20;
const ZONE_GAP = 42;
const BOUNDARY_PAD_X = 20;
const BOUNDARY_HEADER_H = 38;
const BOUNDARY_PAD_BOTTOM = 18;
const CHAR_W_LABEL = 6.6;

/**
 * Pure layout calculation for the local network, any unloaded peer
 * placeholders, and any loaded peer networks. Places local agents in the top
 * zone and peer networks in strictly non-overlapping zones below.
 */
export function computeGraphLayout(local, peers = new Map(), placeholders = []) {
  const peerList = [...peers.values()];
  const activePlaceholders = placeholders.filter((p) => !peers.has(p));

  const rowWidth = (count) => {
    const n = Math.max(count, 1);
    return n * NODE_W + (n - 1) * GAP_X;
  };
  const boundaryLabel = (origin) => `peer site: ${origin || 'unknown'} (runs locally)`;
  const boundaryWidth = (p) => {
    const nodesW = rowWidth(p.internal.length);
    const labelW = boundaryLabel(p.origin).length * CHAR_W_LABEL + 24;
    return Math.max(nodesW, labelW) + BOUNDARY_PAD_X * 2;
  };

  const localW = local ? rowWidth(local.internal.length) : NODE_W;
  const placeholderW = activePlaceholders.length ? rowWidth(activePlaceholders.length) : 0;
  const maxPeerW = peerList.reduce((acc, p) => Math.max(acc, boundaryWidth(p)), 0);
  const contentW = Math.max(localW, placeholderW, maxPeerW, NODE_W);
  const width = contentW + PAD_X * 2;

  const nodes = new Map(); // name -> { x, y, peer, role, placeholder? }
  const boundaries = [];
  const edges = [];

  let cursorY = PAD_TOP;
  let localBottom = 0;
  let localRight = PAD_X;

  if (local) {
    const frontX = PAD_X + (contentW - NODE_W) / 2;
    nodes.set(local.front, { x: frontX, y: cursorY, peer: false, role: 'front agent' });
    localRight = Math.max(localRight, frontX + NODE_W);

    if (local.internal.length > 0) {
      const innerRowW = rowWidth(local.internal.length);
      const startX = PAD_X + (contentW - innerRowW) / 2;
      const innerY = cursorY + NODE_H + ROW_GAP;
      local.internal.forEach((name, i) => {
        const nx = startX + i * (NODE_W + GAP_X);
        nodes.set(name, { x: nx, y: innerY, peer: false, role: 'internal agent' });
        localRight = Math.max(localRight, nx + NODE_W);
      });
      localBottom = innerY + NODE_H;
    } else {
      localBottom = cursorY + NODE_H;
    }

    for (const edge of local.edges) {
      if (edge.peerLink) {
        const loadedPeer = peers.get(edge.to);
        edges.push({ from: edge.from, to: loadedPeer ? loadedPeer.front : edge.to, peerLink: true });
      } else {
        edges.push({ from: edge.from, to: edge.to });
      }
    }

    cursorY = localBottom + ZONE_GAP;
  }

  // Unloaded peer placeholders live cleanly inside the lower peer zone.
  if (activePlaceholders.length > 0) {
    const phRowW = rowWidth(activePlaceholders.length);
    const startX = PAD_X + (contentW - phRowW) / 2;
    activePlaceholders.forEach((name, i) => {
      nodes.set(name, {
        x: startX + i * (NODE_W + GAP_X),
        y: cursorY,
        peer: true,
        placeholder: true,
        role: 'peer (consent-gated)',
      });
    });
    cursorY += NODE_H + ZONE_GAP;
  }

  // Each loaded peer network gets its own strictly disjoint dashed boundary box.
  for (const p of peerList) {
    const bW = boundaryWidth(p);
    const bX = PAD_X + (contentW - bW) / 2;
    const bY = cursorY;
    const innerTop = bY + BOUNDARY_HEADER_H;

    let bottom = innerTop;
    if (p.front) {
      nodes.set(p.front, {
        x: bX + (bW - NODE_W) / 2,
        y: innerTop,
        peer: true,
        role: 'peer front',
      });
      bottom = innerTop + NODE_H;
    }

    if (p.internal.length > 0) {
      const innerRowW = rowWidth(p.internal.length);
      const startX = bX + (bW - innerRowW) / 2;
      const innerY = p.front ? innerTop + NODE_H + ROW_GAP : innerTop;
      p.internal.forEach((name, i) => {
        nodes.set(name, {
          x: startX + i * (NODE_W + GAP_X),
          y: innerY,
          peer: true,
          role: 'peer agent',
        });
      });
      bottom = innerY + NODE_H;
    }

    const bH = bottom - bY + BOUNDARY_PAD_BOTTOM;
    boundaries.push({
      x: bX,
      y: bY,
      width: bW,
      height: bH,
      label: boundaryLabel(p.origin),
    });

    for (const edge of p.edges) {
      edges.push({ from: edge.from, to: edge.to });
    }

    cursorY = bY + bH + ZONE_GAP;
  }

  const height = Math.max(cursorY - ZONE_GAP + PAD_BOTTOM, PAD_TOP + NODE_H + PAD_BOTTOM);
  const routeX = Math.max(localRight + 24, width - PAD_X + 6);
  const svgWidth = edges.some((e) => e.peerLink) ? Math.max(width, routeX + 18) : width;

  return { width: svgWidth, height, routeX, nodes, edges, boundaries };
}

export class Graph {
  constructor(container, { onSelectAgent = null } = {}) {
    this.container = container;
    this.onSelectAgent = onSelectAgent;
    this.local = null;
    this.placeholders = [];
    this.peers = new Map();
    this.agentMeta = new Map(); // name -> { name, origin, role, description, instructions, tools }
    this.activeAgents = new Set();
    this.selectedAgent = null;
    this.nodes = new Map();
    this.edges = [];
    this.boundaries = [];
  }

  /** Lay out a network: local at top, or peer in its own disjoint zone below. */
  setNetwork(network, { peer = false, origin = null } = {}) {
    const agents = [...network.agents.values()];
    const front = network.frontAgent;
    const internal = agents.filter((a) => a.name !== front.name).map((a) => a.name);
    const agentNames = new Set(agents.map((a) => a.name));

    for (const a of agents) {
      this.agentMeta.set(a.name, {
        name: a.name,
        origin: peer ? (origin ?? 'peer') : 'local',
        role: peer
          ? (a.name === front.name ? 'peer front' : 'peer agent')
          : (a.name === front.name ? 'front agent' : 'internal agent'),
        description: a.function?.description ?? '',
        instructions: a.instructions ?? '',
        tools: [...(a.tools ?? [])],
      });
    }

    if (peer) {
      const edges = [];
      for (const agent of agents) {
        for (const ref of agent.tools ?? []) {
          if (!ref.startsWith('action:') && agentNames.has(ref)) {
            edges.push({ from: agent.name, to: ref });
          }
        }
      }
      const key = network.name ?? origin ?? front.name;
      this.peers.set(key, { key, origin, front: front.name, internal, edges });
      this.render();
      return;
    }

    const edges = [];
    const placeholders = [];
    for (const agent of agents) {
      for (const ref of agent.tools ?? []) {
        if (ref.startsWith('action:')) continue;
        if (agentNames.has(ref)) {
          edges.push({ from: agent.name, to: ref });
        } else {
          if (!placeholders.includes(ref)) placeholders.push(ref);
          edges.push({ from: agent.name, to: ref, peerLink: true });
        }
      }
    }
    this.local = { front: front.name, internal, edges };
    this.placeholders = placeholders;
    this.peers.clear();
    this.render();
  }

  /** Lay out a loaded peer network from its agent names (first = front). */
  setPeerAgents(names, origin, peerName, agentMetaList = []) {
    if (!Array.isArray(names) || names.length === 0) return;
    const [front, ...internal] = names;
    const key = peerName ?? origin ?? front;
    const edges = internal.map((name) => ({ from: front, to: name }));
    this.peers.set(key, { key, origin, front, internal, edges });

    if (Array.isArray(agentMetaList) && agentMetaList.length > 0) {
      for (const meta of agentMetaList) {
        this.agentMeta.set(meta.name, {
          name: meta.name,
          origin: origin ?? 'peer',
          role: meta.name === front ? 'peer front' : 'peer agent',
          description: meta.description ?? '',
          instructions: meta.instructions ?? '',
          tools: [...(meta.tools ?? [])],
        });
      }
    } else {
      names.forEach((name, i) => {
        if (!this.agentMeta.has(name)) {
          this.agentMeta.set(name, {
            name,
            origin: origin ?? 'peer',
            role: i === 0 ? 'peer front' : 'peer agent',
            description: 'Loaded from peer network manifest.',
            instructions: '',
            tools: i === 0 ? internal : [],
          });
        }
      });
    }
    this.render();
  }

  /** Remove all loaded peer networks (restores symbolic placeholders). */
  resetPeers() {
    this.peers.clear();
    for (const [name, meta] of this.agentMeta.entries()) {
      if (meta.origin !== 'local') this.agentMeta.delete(name);
    }
    if (this.selectedAgent && !this.agentMeta.has(this.selectedAgent)) {
      this.selectedAgent = null;
      this.onSelectAgent?.(null);
    }
    this.render();
  }

  setSelected(agentName) {
    this.selectedAgent = agentName;
    this.render();
  }

  setActive(agentName) {
    this.activeAgents.clear();
    if (agentName) this.activeAgents.add(agentName);
    this.render();
  }

  markActive(agentName) {
    if (!agentName) return;
    this.activeAgents.add(agentName);
    this.render();
  }

  markInactive(agentName) {
    if (!agentName) return;
    this.activeAgents.delete(agentName);
    this.render();
  }

  clearActive() {
    this.activeAgents.clear();
    this.render();
  }

  getAgentMeta(name) {
    if (this.agentMeta.has(name)) return this.agentMeta.get(name);
    if (this.placeholders.includes(name)) {
      return {
        name,
        origin: 'unresolved peer',
        role: 'peer (consent-gated)',
        description: `Symbolic peer reference "${name}". Loaded from links.json and executed locally only after explicit user consent.`,
        instructions: '',
        tools: [],
      };
    }
    return null;
  }

  render() {
    const layout = computeGraphLayout(this.local, this.peers, this.placeholders);
    this.nodes = layout.nodes;
    this.edges = layout.edges;
    this.boundaries = layout.boundaries;

    const defsSvg = `
      <defs>
        <marker id="arrow-local" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M 0 1 L 7 4 L 0 7 z" fill="#46566c"></path>
        </marker>
        <marker id="arrow-active" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M 0 1 L 7 4 L 0 7 z" fill="#4cc2ff"></path>
        </marker>
        <marker id="arrow-peer" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M 0 1 L 7 4 L 0 7 z" fill="#f0b429"></path>
        </marker>
      </defs>`;

    const edgeSvg = layout.edges
      .filter((e) => layout.nodes.has(e.from) && layout.nodes.has(e.to))
      .map((e) => {
        const from = layout.nodes.get(e.from);
        const to = layout.nodes.get(e.to);
        const edgeActive = this.activeAgents.has(e.to) || (this.activeAgents.has(e.from) && e.peerLink && this.peers.size > 0);
        if (e.peerLink) {
          const sx = from.x + NODE_W;
          const sy = from.y + NODE_H / 2;
          const tx = to.x + NODE_W + 2;
          const ty = to.y + NODE_H / 2;
          const rx = layout.routeX;
          const cls = `edge peer-link${edgeActive ? ' flowing' : ''}`;
          return `<path class="${cls}" marker-end="url(#arrow-peer)" d="M ${sx} ${sy} H ${rx - 10} Q ${rx} ${sy} ${rx} ${sy + 10} V ${ty - 10} Q ${rx} ${ty} ${rx - 10} ${ty} H ${tx}"/>`;
        }
        const x1 = from.x + NODE_W / 2;
        const y1 = from.y + NODE_H;
        const x2 = to.x + NODE_W / 2;
        const y2 = to.y - 2;
        const marker = edgeActive ? 'arrow-active' : 'arrow-local';
        const cls = `edge${edgeActive ? ' active-edge flowing' : ''}`;
        return `<line class="${cls}" marker-end="url(#${marker})" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"/>`;
      })
      .join('');

    const boundarySvg = layout.boundaries
      .map(
        (b) => `<rect class="boundary" x="${b.x}" y="${b.y}" width="${b.width}" height="${b.height}"/>
                <text class="boundary-label" x="${b.x + 12}" y="${b.y + 22}">${escapeHtml(b.label)}</text>`,
      )
      .join('');

    const nodeSvg = [...layout.nodes.entries()]
      .map(([name, n]) => {
        const cls = [
          'node',
          n.peer ? 'peer' : '',
          n.placeholder ? 'placeholder' : '',
          this.activeAgents.has(name) ? 'active' : '',
          this.selectedAgent === name ? 'selected' : '',
        ].filter(Boolean).join(' ');
        const title = n.placeholder
          ? `${name} — peer network (click to inspect)`
          : `${name} — ${n.role} (click to inspect)`;
        return `
        <g class="${cls}" data-agent="${escapeHtml(name)}" role="button" tabindex="0" aria-label="${escapeHtml(title)}">
          <title>${escapeHtml(title)}</title>
          <rect x="${n.x}" y="${n.y}" width="${NODE_W}" height="${NODE_H}" rx="9"></rect>
          <text class="node-name" x="${n.x + NODE_W / 2}" y="${n.y + 22}" text-anchor="middle">${escapeHtml(name)}</text>
          <text class="node-role" x="${n.x + NODE_W / 2}" y="${n.y + 38}" text-anchor="middle">${escapeHtml(n.role)}</text>
        </g>`;
      })
      .join('');

    this.container.innerHTML =
      `<svg viewBox="0 0 ${layout.width} ${layout.height}" role="img" aria-label="Agent network graph">` +
      `${defsSvg}${boundarySvg}${edgeSvg}${nodeSvg}</svg>`;

    if (typeof this.container.querySelectorAll === 'function') {
      for (const el of this.container.querySelectorAll('.node[data-agent]')) {
        const pick = () => {
          const name = el.getAttribute('data-agent');
          this.selectedAgent = this.selectedAgent === name ? null : name;
          this.onSelectAgent?.(this.selectedAgent ? this.getAgentMeta(this.selectedAgent) : null);
          this.render();
        };
        el.addEventListener('click', pick);
        el.addEventListener('keydown', (ev) => {
          if (ev.key === 'Enter' || ev.key === ' ') {
            ev.preventDefault();
            pick();
          }
        });
      }
    }
  }
}
