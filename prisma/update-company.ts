import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

async function main() {
  console.log('🌱 Updating company name to شركة الاتحاد...');

  try {
    // Update company settings with the new name and specific work times
    // (id is a cuid string — match the first row instead of a numeric id)
    const data = {
      companyName: "شركة الاتحاد",
      workStartTime: "08:00",
      workEndTime: "16:00",
      gracePeriodMinutes: 15
    };
    const existing = await prisma.companySettings.findFirst();
    const settings = existing
      ? await prisma.companySettings.update({
          where: { id: existing.id },
          data,
        })
      : await prisma.companySettings.create({ data });

    console.log('✅ Company settings updated:', settings.companyName);
    console.log('⏰ Work Start:', settings.workStartTime);
    console.log('⏰ Work End:', settings.workEndTime);
    console.log('⏰ Grace Period:', settings.gracePeriodMinutes, 'minutes');
    console.log('🎉 Company name and settings updated successfully!');

  } catch (error) {
    console.error('❌ Error updating company settings:', error);
    throw error;
  }
}

main()
  .catch((e) => {
    console.error('❌ Update failed:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
