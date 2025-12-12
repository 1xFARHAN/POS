import { ExtractJwt, Strategy } from 'passport-jwt';
import { PassportStrategy } from '@nestjs/passport';
import { Injectable } from '@nestjs/common';

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor() {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: process.env.JWT_SECRET || 'secretKey', // Env variable use karein
    });
  }

  async validate(payload: any) {
    // Ye object 'req.user' ban jayega
    return { 
        userId: payload.sub, 
        email: payload.email, 
        role: payload.role,
        branchId: payload.branchId,
        organizationId: payload.organizationId
    };
  }
}