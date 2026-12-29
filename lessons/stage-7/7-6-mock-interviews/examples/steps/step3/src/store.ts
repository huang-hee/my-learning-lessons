/** 内存里的库，给示例和额外要求的核对用。这个文件不用改。 */
import type { Rejected, Store, Ticket } from './sync.ts';

export class DemoStore implements Store {
  cursor = 0;
  tickets = new Map<number, Ticket>();
  rejected = new Map<number, Rejected>();
  loadCursor = (): Promise<number> => Promise.resolve(this.cursor);
  saveCursor = (no: number): Promise<void> => {
    this.cursor = no;
    return Promise.resolve();
  };
  saveTickets = (tickets: Ticket[]): Promise<void> => {
    for (const ticket of tickets) this.tickets.set(ticket.no, ticket);
    return Promise.resolve();
  };
  saveRejected = (rejected: Rejected[]): Promise<void> => {
    for (const item of rejected) this.rejected.set(item.row.no, item);
    return Promise.resolve();
  };
}
