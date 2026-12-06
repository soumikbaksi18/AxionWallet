import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import { filter, type Observable, Subject } from 'rxjs';

export type AgentEvent = {
  agentId: string;
  account: string;
  type: 'decision' | 'agent' | 'position';
  data: unknown;
};

/** In-process feed of what agents do, for the SSE stream. */
@Injectable()
export class AgentEvents implements OnModuleDestroy {
  private readonly subject = new Subject<AgentEvent>();

  emit(event: AgentEvent): void {
    this.subject.next(event);
  }

  for(account: string, agentId: string): Observable<AgentEvent> {
    return this.subject.pipe(
      filter((e) => e.account === account && e.agentId === agentId),
    );
  }

  onModuleDestroy(): void {
    this.subject.complete();
  }
}
