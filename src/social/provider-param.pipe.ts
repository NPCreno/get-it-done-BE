import { Injectable, NotFoundException, PipeTransform } from '@nestjs/common';
import { API_CONTRACT } from 'src/common/api-contract';
import { isSocialProvider, SocialProvider } from './social-providers';

/** `:provider` must be one of API_CONTRACT.social.providers, else 404. */
@Injectable()
export class ProviderParamPipe implements PipeTransform<
  unknown,
  SocialProvider
> {
  transform(value: unknown): SocialProvider {
    if (!isSocialProvider(value))
      throw new NotFoundException(API_CONTRACT.social.messages.unknownProvider);
    return value;
  }
}
