import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { API_CONTRACT } from 'src/common/api-contract';
import { CreateProjectDto } from './dto/create-project-dto';
import { UpdateProjectDto } from './dto/update-project-dto';
import { finishedAtFor } from './projects.service';

const errorsOf = <T extends object>(cls: new () => T, body: object) =>
  validateSync(plainToInstance(cls, body), { whitelist: true }).map(
    (e) => e.property,
  );

describe('project status (R3a)', () => {
  it('UpdateProjectDto takes active, finished or archived', () => {
    for (const status of API_CONTRACT.projects.statuses)
      expect(errorsOf(UpdateProjectDto, { status })).toEqual([]);
    expect(errorsOf(UpdateProjectDto, {})).toEqual([]);
  });

  it('anything else is rejected', () => {
    for (const status of ['paused', 'Active', '', null, 1])
      expect(errorsOf(UpdateProjectDto, { status })).toEqual(['status']);
  });

  it('CreateProjectDto has no status: whitelisting strips it', () => {
    const dto = plainToInstance(CreateProjectDto, {
      title: 'Proj',
      color: '#336699',
      colorLabel: 'Blue',
      status: 'archived',
    });
    const errs = validateSync(dto, { whitelist: true });
    expect(errs).toEqual([]);
    expect((dto as unknown as Record<string, unknown>).status).toBeUndefined();
  });

  it('finished stamps the database now(); other statuses clear finishedAt', () => {
    expect(finishedAtFor('finished')!()).toBe('now()');
    expect(finishedAtFor('active')).toBeNull();
    expect(finishedAtFor('archived')).toBeNull();
  });
});
