#import <CoreFoundation/CoreFoundation.h>
#import <Foundation/Foundation.h>
#import <IOKit/IOKitLib.h>
#include <math.h>
#include <stdint.h>
#include <stdio.h>

extern CFTypeRef IOHIDEventSystemClientCreate(CFAllocatorRef allocator);
extern int32_t IOHIDEventSystemClientSetMatching(CFTypeRef client, CFDictionaryRef matching);
extern CFArrayRef IOHIDEventSystemClientCopyServices(CFTypeRef client);
extern CFTypeRef IOHIDServiceClientCopyProperty(CFTypeRef service, CFStringRef key);
extern CFTypeRef IOHIDServiceClientCopyEvent(CFTypeRef service, int64_t type, int options, int64_t timeout);
extern double IOHIDEventGetFloatValue(CFTypeRef event, int64_t field);

static double cpuTemperatureCelsius(void) {
    int usagePage = 0xff00;
    int usage = 5;
    CFNumberRef pageValue = CFNumberCreate(kCFAllocatorDefault, kCFNumberIntType, &usagePage);
    CFNumberRef usageValue = CFNumberCreate(kCFAllocatorDefault, kCFNumberIntType, &usage);
    const void *keys[] = { CFSTR("PrimaryUsagePage"), CFSTR("PrimaryUsage") };
    const void *values[] = { pageValue, usageValue };
    CFDictionaryRef matching = CFDictionaryCreate(
        kCFAllocatorDefault,
        keys,
        values,
        2,
        &kCFTypeDictionaryKeyCallBacks,
        &kCFTypeDictionaryValueCallBacks
    );
    CFTypeRef client = IOHIDEventSystemClientCreate(kCFAllocatorDefault);
    double hottestCpuSensor = NAN;

    if (client && matching) {
        IOHIDEventSystemClientSetMatching(client, matching);
        CFArrayRef services = IOHIDEventSystemClientCopyServices(client);
        if (services) {
            for (CFIndex index = 0; index < CFArrayGetCount(services); index++) {
                CFTypeRef service = CFArrayGetValueAtIndex(services, index);
                CFStringRef product = IOHIDServiceClientCopyProperty(service, CFSTR("Product"));
                char name[256] = { 0 };
                if (!product || !CFStringGetCString(product, name, sizeof(name), kCFStringEncodingUTF8)) {
                    if (product) CFRelease(product);
                    continue;
                }
                CFRelease(product);

                NSString *lowercaseName = [[NSString stringWithUTF8String:name] lowercaseString];
                BOOL isCpuSensor = [lowercaseName containsString:@"cpu"]
                    || [lowercaseName containsString:@"tdie"]
                    || [lowercaseName containsString:@"acc"]
                    || [lowercaseName containsString:@"soc"];
                if (!isCpuSensor) continue;

                CFTypeRef event = IOHIDServiceClientCopyEvent(service, 15, 0, 0);
                if (!event) continue;
                double temperature = IOHIDEventGetFloatValue(event, (int64_t)15 << 16);
                CFRelease(event);
                if (isfinite(temperature) && temperature > -20.0 && temperature < 150.0
                    && (!isfinite(hottestCpuSensor) || temperature > hottestCpuSensor)) {
                    hottestCpuSensor = temperature;
                }
            }
            CFRelease(services);
        }
        CFRelease(client);
    } else if (client) {
        CFRelease(client);
    }

    if (matching) CFRelease(matching);
    if (pageValue) CFRelease(pageValue);
    if (usageValue) CFRelease(usageValue);
    return hottestCpuSensor;
}

static const char *thermalStateName(NSProcessInfoThermalState state) {
    switch (state) {
        case NSProcessInfoThermalStateNominal:
            return "nominal";
        case NSProcessInfoThermalStateFair:
            return "fair";
        case NSProcessInfoThermalStateSerious:
            return "serious";
        case NSProcessInfoThermalStateCritical:
            return "critical";
        default:
            return "unknown";
    }
}

int main(void) {
    @autoreleasepool {
        double celsius = cpuTemperatureCelsius();
        printf("{\"thermalState\":\"%s\",\"cpuTemperatureF\":",
            thermalStateName([NSProcessInfo processInfo].thermalState));
        if (isfinite(celsius)) {
            printf("%.1f}\n", celsius * 9.0 / 5.0 + 32.0);
        } else {
            puts("null}");
        }
    }
    return 0;
}
