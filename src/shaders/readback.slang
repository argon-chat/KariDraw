import sk.gpu;
import sk.gpu.grid;
import sk.gpu.pack;

struct PixelRegion
{
    uint2 size;
    uint firstRow;
    uint straightAlpha;
};

// Pack tightly spaced RGBA8 rows for the eyedropper, raster tools and exported images.
[SkWorkgroup(8, 8)]
struct Readback : IComputeKernel
{
    Texture2D<float4> image;
    RWStructuredBuffer<uint> pixels;
    ConstantBuffer<PixelRegion> region;

    void run(uint3 id)
    {
        if (!inGrid(id.xy, region.size))
            return;
        float4 c = image.Load(int3(int(id.x), int(id.y + region.firstRow), 0));
        if (region.straightAlpha != 0u && c.a > 0.0)
            c.rgb /= c.a;
        pixels[gridIndex(id.xy, region.size)] = packRgba8(c);
    }
};
