import type { Response } from 'express';

export interface StreamEvent {
  type:
    | 'CONNECTED'
    | 'AGENT_STATUS'
    | 'AGENT_MESSAGE'
    | 'MISSION_UPDATE'
    | 'DISPATCH_UPDATE'
    | 'INCIDENT_UPDATE'
    | 'INVENTORY_UPDATE'
    | 'HAZARD_UPDATE'
    | 'AUDIT_EVENT'
    | 'AUTOMATION_TRIGGERED';
  timestamp: string;
  data: unknown;
}

class EventBus {
  private clients = new Set<Response>();

  addClient(res: Response): void {
    this.clients.add(res);
    this.sendTo(res, {
      type: 'CONNECTED',
      timestamp: new Date().toISOString(),
      data: { clients: this.clients.size },
    });
  }

  removeClient(res: Response): void {
    this.clients.delete(res);
  }

  emit(type: StreamEvent['type'], data: unknown): void {
    const payload: StreamEvent = {
      type,
      timestamp: new Date().toISOString(),
      data,
    };
    for (const client of this.clients) {
      this.sendTo(client, payload);
    }
  }

  private sendTo(res: Response, payload: StreamEvent): void {
    try {
      res.write(`event: ${payload.type}\ndata: ${JSON.stringify(payload)}\n\n`);
    } catch {
      this.clients.delete(res);
    }
  }
}

export const eventBus = new EventBus();
