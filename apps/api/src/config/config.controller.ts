import { Controller, Get, Inject, Param } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from '../auth/auth.decorators';
import { Errors } from '../common/errors';
import { DATABASE, type Database } from '../database/database';

/** Public reference data used by registration forms and filters. */
@ApiTags('Configuration')
@Controller('v1/config')
export class ConfigController {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  @Get('countries')
  @Public()
  @ApiOperation({ summary: 'Countries, with whether EGA Connect is open there yet.' })
  async countries() {
    const { rows } = await this.db.query(
      `select code, name, currency_code as "currencyCode", default_locale as "locale", regions_label as "regionsLabel",
              registration_number_example as "registrationNumberExample", is_active as "isActive"
         from config.country order by is_active desc, name`,
    );
    return rows;
  }

  @Get('countries/:code/regions')
  @Public()
  @ApiOperation({ summary: 'Regions of a country (provinces in South Africa).' })
  async regions(@Param('code') code: string) {
    const { rows } = await this.db.query('select code, name from config.region where country_code = $1 order by name', [code.toUpperCase()]);
    if (!rows.length) throw Errors.notFound('Country regions');
    return rows;
  }

  @Get('industries')
  @Public()
  @ApiOperation({ summary: 'Industry taxonomy.' })
  async industries() {
    const { rows } = await this.db.query('select code, name, parent_code as "parentCode" from config.industry order by name');
    return rows;
  }

  @Get('document-categories')
  @Public()
  @ApiOperation({ summary: 'Types of documents in the Business Passport, with the country each applies to (if any).' })
  async documentCategories() {
    const { rows } = await this.db.query(
      `select key, name, default_tier as "defaultTier", is_required as required, has_expiry as "hasExpiry", country_code as "countryCode"
         from config.document_category order by position`,
    );
    return rows;
  }

  @Get('feature-flags')
  @Public()
  @ApiOperation({ summary: 'Which optional capabilities are switched on (payments, SMS, AI and others).' })
  async flags() {
    const { rows } = await this.db.query('select key, enabled, description from config.feature_flag order by key');
    return rows;
  }
}

@ApiTags('Health')
@Controller()
export class HealthController {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  @Get('health')
  @Public()
  @ApiOperation({ summary: 'Liveness and database check.' })
  async health() {
    await this.db.query('select 1');
    return { status: 'ok' };
  }
}
