import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { CreateFeedbackDto } from './dto/create-feedback.dto';

/** Errors by property, as the global ValidationPipe would report them. */
function errors(body: Record<string, unknown>): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const e of validateSync(plainToInstance(CreateFeedbackDto, body), {
    whitelist: true,
  }))
    out[e.property] = Object.keys(e.constraints ?? {});
  return out;
}

const ok = () => ({
  category: 'idea',
  message: 'Let me pick a color for each board.',
  page: '/dashboard',
});

describe('CreateFeedbackDto (FEAT-06)', () => {
  it('a normal body is valid, with or without a page', () => {
    expect(errors(ok())).toEqual({});
    const { page: _, ...noPage } = ok();
    expect(errors(noPage)).toEqual({});
  });

  it('category is bug, idea or other', () => {
    for (const category of ['bug', 'idea', 'other'])
      expect(errors({ ...ok(), category })).toEqual({});
    expect(errors({ ...ok(), category: 'praise' }).category).toEqual(['isIn']);
    expect(errors({ ...ok(), category: undefined }).category).toEqual(['isIn']);
  });

  it('message: 3 to 2,000 characters after trimming, no NUL', () => {
    expect(errors({ ...ok(), message: '   ab   ' }).message).toContain(
      'minLength',
    );
    expect(errors({ ...ok(), message: '  abc  ' })).toEqual({});
    expect(errors({ ...ok(), message: 'a'.repeat(2000) })).toEqual({});
    expect(errors({ ...ok(), message: 'a'.repeat(2001) }).message).toContain(
      'maxLength',
    );
    expect(errors({ ...ok(), message: 'abc\u0000' }).message).toContain(
      'matches',
    );
    expect(errors({ ...ok(), message: 42 }).message).toContain('isString');
  });

  it('page: an app path up to 200 characters', () => {
    expect(errors({ ...ok(), page: '/projects/PRJ-1?tab=board' })).toEqual({});
    expect(errors({ ...ok(), page: 'https://evil.example/x' }).page).toEqual([
      'matches',
    ]);
    expect(errors({ ...ok(), page: '/a b' }).page).toEqual(['matches']);
    expect(errors({ ...ok(), page: '/' + 'a'.repeat(200) }).page).toContain(
      'maxLength',
    );
  });

  it('the trimmed message is what is stored', () => {
    const dto = plainToInstance(CreateFeedbackDto, {
      ...ok(),
      message: '  hello there \n',
    });
    expect(dto.message).toBe('hello there');
  });
});
