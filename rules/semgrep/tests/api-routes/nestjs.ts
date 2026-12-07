// @ts-nocheck
/* eslint-disable */
// Test cases for phase2/rules/semgrep/api-routes/nestjs.yml (NOT RUN YET; decorator range/line semantics are
// UNVERIFIED, so the annotation lines below may need a one-line shift after the first real run).
import { Controller, Get, Post, Delete, UseGuards } from '@nestjs/common';

// ruleid: api-route-nest-controller
@Controller('users')
class UsersController {
  // ruleid: api-route-nest-method-root
  @Get()
  list() {
    return [];
  }

  // ruleid: api-route-nest-method
  @Get(':id')
  one() {
    return {};
  }

  // ruleid: api-route-nest-method
  @Post('invite')
  async invite() {
    return {};
  }

  // ruleid: api-route-nest-method-dynamic
  @Delete(ITEM_PATH)
  remove() {}

  // match range starts at the first decorator line, so nest-method also matches here
  // ruleid: api-route-nest-guard-method, api-route-nest-method
  @UseGuards(AuthGuard('jwt'))
  @Post('secure')
  secure() {}
}

// ruleid: api-route-nest-controller-bare
@Controller()
class HealthController {
  // ruleid: api-route-nest-method-root
  @Get()
  ping() {}
}

// ruleid: api-route-nest-guard-class
@UseGuards(AuthGuard('jwt'))
class AdminController {
  helper() {}
}

// ruleid: api-route-nest-global-prefix
app.setGlobalPrefix('api');

// ok: api-route-nest-global-prefix
app.setGlobalPrefix(PREFIX);

class NotAController {
  // ok: api-route-nest-method
  other() {}
}
