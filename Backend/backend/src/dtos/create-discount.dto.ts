import { IsArray, IsBoolean, IsDateString, IsEnum, IsNotEmpty, IsNumber, IsOptional, IsString } from "class-validator";

export class CreateDiscountDto {
  @IsString()
  @IsNotEmpty()
  name: string;

  @IsEnum(['percentage', 'fixed'])
  type: string;

  @IsNumber()
  value: number;

  @IsEnum(['product', 'category'])
  scope: string;
  
  @IsArray()
  @IsString({ each: true })
  @IsNotEmpty()
  targetIds: string[];

  @IsDateString() // Frontend datetime-local string bhejta hai
  validUntil: string;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}