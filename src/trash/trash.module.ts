import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from 'src/auth/auth.module';
import { TrashItemEntity } from './models/trash-item.entity';
import { TrashService } from './trash.service';
import { InternalTrashController, TrashController } from './trash.controller';

/** FEAT-21a: the trash (list, restore, delete forever, the 30-day purge). */
@Module({
  imports: [TypeOrmModule.forFeature([TrashItemEntity]), AuthModule],
  providers: [TrashService],
  controllers: [TrashController, InternalTrashController],
  exports: [TrashService],
})
export class TrashModule {}
