import { Module } from '@nestjs/common';
import { MailService } from './mail.service';

/** FEAT-02a: transactional email through Brevo's HTTP API. */
@Module({
  providers: [MailService],
  exports: [MailService],
})
export class MailModule {}
